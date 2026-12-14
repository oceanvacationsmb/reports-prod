"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Building2,
  CircleDollarSign,
  Eye,
  FileArchive,
  Home,
  Lock,
  Unlock,
  LogOut,
  MapPinned,
  Plus,
  Save,
  Settings,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  Download,
  FileText,
  Mail,
  Pencil,
  Printer,
  Send
} from "lucide-react";
import { AdminIncome } from "@/components/AdminIncome";
import { OwnerPortal } from "@/components/OwnerPortal";
import { SimpleReportsPage } from "@/components/SimpleReportsPage";
import { TaxHistory } from "@/components/TaxHistory";
import { TaxesPage } from "@/components/TaxesPage";
import { ToolBox, ToolBoxNav } from "@/components/ToolBox";
import { JurisdictionSelect, JurisdictionSettings } from "@/components/JurisdictionSettings";
import { batchConfirmCopy, batchResultTitle, type BatchRecipient } from "@/lib/owner-batch";
import { reportPropertyChoices, reportYearChoices, sameProperty } from "@/lib/reporting/report-options";
import { ownerReportReservationQuery } from "@/lib/reporting/reservation-query";
import { pmcFractionFromInput, percentPointsFromInput, storedPmcFraction } from "@/lib/reporting/rates";
import type { ReportKey, SessionUser } from "@/lib/types";

type Owner = {
  _id: string;
  name: string;
  archived?: boolean;
  email?: string;
  type: "draft" | "payout" | "split";
  percent?: number;
  splitOwnerPercent?: number;
  salesFeePercent?: number;
  cleaningFee?: number;
  cleaningCaps?: unknown[];
  taxFlags?: Record<string, boolean>;
  guestyReportUrl?: string;
  guestyAllPropertiesUrl?: string;
  properties?: string[];
  legacyImport?: {
    reservationCount?: number;
    warning?: string;
  };
  recurringCharges?: unknown[];
  monthlyRecurringCharges?: unknown[];
  specificDateRecurringCharges?: unknown[];
  dateRangeRecurringCharges?: unknown[];
};

type Expense = {
  _id: string;
  ownerId: string;
  property: string;
  type: string;
  vendor?: string;
  amount: number;
  notes?: string;
  invoiceUrl?: string;
  month: number;
  year: number;
};

type SavedReport = {
  _id: string;
  ownerId?: string | null;
  reportKey?: string;
  reportTitle: string;
  periodLabel: string;
  htmlSnapshot?: string;
  shareId: string;
  createdAt: string;
};

type Property = {
  excludeFromTaxReport?: boolean;
  _id: string;
  name: string;
  reportAddress?: string;
  street?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  managedFrom?: string;
  managedTo?: string;
  jurisdictionId?: string;
  municipality?: string;
  taxFlags?: Record<string, boolean>;
};

type Vendor = {
  _id: string;
  name: string;
  phone?: string;
};

type ExpenseTypeOption = {
  _id: string;
  name: string;
};

type StatementEdit = {
  kind: string;
  id: string;
  isOwnerStay: boolean;
  isNew?: boolean;
  fields: { key: string; label: string; type: "text" | "number" | "date" }[];
  values: Record<string, string>;
  originalValues: Record<string, string>;
};

type ReportResponse = {
  title: string;
  periodLabel: string;
  html: string;
  summary: Record<string, string | number>;
};

type SavedReportResponse = {
  savedReport: SavedReport;
};

type EmailDraft = {
  to: string;
  subject: string;
  message: string;
  reportLink: string;
};

type StatementLockState = {
  ownerId: string;
  year: number;
  month: number;
  locked: boolean;
  previouslySent?: boolean;
  sentShareId?: string;
  sentAt?: string;
  lockedAt: string;
  shareId: string;
  recurring: { label: string; amount: number }[];
};

type LockResponse = {
  created?: boolean;
  locked: boolean;
  lockedAt?: string;
  shareId: string;
  recurring: { label: string; amount: number }[];
  report: ReportResponse;
};

type TabKey = "reports" | "taxes" | "taxTest" | "taxHistory" | "simpleReports" | "income" | "owners" | "expenses" | "saved" | "settings" | "archive" | "taxSettings" | "toolSettings" | "vendorSettings" | "expenseTypeSettings";

const reportOptions: { key: ReportKey; label: string; adminOnly?: boolean }[] = [
  { key: "statement", label: "Statement" },
  { key: "summary", label: "Owner Summary", adminOnly: true },
  { key: "1099", label: "1099" }
];

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];

function money(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value || 0);
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body instanceof FormData ? init.headers : { "Content-Type": "application/json", ...(init?.headers || {}) }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data as T;
}

function parseArray(value: string, label: string) {
  if (!value.trim()) return [];
  const parsed = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`);
  return parsed;
}

function stringify(value: unknown) {
  return JSON.stringify(value || [], null, 2);
}

function isAggregateOwner(owner: Owner) {
  return owner.name.trim().toLowerCase() === "all properties";
}

function parseFormArray<T>(value: string): T[] {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const emptyOwnerForm = {
  name: "",
  email: "",
  type: "draft",
  percent: "0",
  splitOwnerPercent: "0",
  salesFeePercent: "0",
  cleaningFee: "0",
  guestyReportUrl: "",
  guestyAllPropertiesUrl: "",
  properties: "[]",
  portalPassword: "",
  recurringCharges: "[]",
  monthlyRecurringCharges: "[]",
  specificDateRecurringCharges: "[]",
  dateRangeRecurringCharges: "[]",
  cleaningCaps: "[]",
  taxFlags: new Set<string>()
};

function freshOwnerForm() {
  return { ...emptyOwnerForm, taxFlags: new Set<string>() };
}

type OwnerArrayField =
  | "recurringCharges"
  | "monthlyRecurringCharges"
  | "specificDateRecurringCharges"
  | "dateRangeRecurringCharges"
  | "cleaningCaps";

const emptyPropertyForm = {
  excludeFromTaxReport: false,
  name: "",
  reportAddress: "",
  street: "",
  city: "",
  state: "",
  postalCode: "",
  managedFrom: "",
  managedTo: "",
  jurisdictionId: "",
  municipality: "",
  taxFlags: new Set<string>()
};

const emptyVendorForm = {
  name: "",
  phone: ""
};

const emptyExpenseTypeForm = {
  name: ""
};

const currentDate = new Date();
const currentYear = currentDate.getFullYear();
const reportYearOptions = reportYearChoices(currentDate).years;
const ownerTaxFlagOptions = ["SC", "HC", "GTC", "NMB", "MB"];
const emptyExpenseForm = {
  property: "",
  type: "",
  vendor: "",
  amount: "",
  notes: "",
  invoiceUrl: "",
  month: String(new Date().getMonth() + 1),
  year: String(currentYear)
};

export function DashboardApp({ user }: { user: SessionUser }) {
  const isAdmin = user.role === "admin";
  if (!isAdmin) return <OwnerPortal user={user} />;

  const [tab, setTab] = useState<TabKey | null>(null);
  const [openNav, setOpenNav] = useState<TabKey[]>(["reports", "simpleReports"]);
  const [expenseSettingsOpen, setExpenseSettingsOpen] = useState(false);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [savedReports, setSavedReports] = useState<SavedReport[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [expenseTypes, setExpenseTypes] = useState<ExpenseTypeOption[]>([]);
  const [selectedOwnerId, setSelectedOwnerId] = useState(user.ownerId || "");
  const [ownerEditingId, setOwnerEditingId] = useState("");
  const [ownerSaveStatus, setOwnerSaveStatus] = useState<{ id: string; error: boolean; text: string } | null>(null);
  const [creatingOwner, setCreatingOwner] = useState(false);
  const [expenseEditingId, setExpenseEditingId] = useState("");
  const [taxOwnerId, setTaxOwnerId] = useState("");
  const [propertyEditingId, setPropertyEditingId] = useState("");
  const [vendorEditingId, setVendorEditingId] = useState("");
  const [expenseTypeEditingId, setExpenseTypeEditingId] = useState("");
  const [ownerForm, setOwnerForm] = useState(freshOwnerForm);
  const [expenseFile, setExpenseFile] = useState<File | null>(null);
  const [expenseForm, setExpenseForm] = useState(emptyExpenseForm);
  const [expenseDialogOpen, setExpenseDialogOpen] = useState(false);
  const [expenseDialogError, setExpenseDialogError] = useState("");
  const expenseDialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    if (expenseDialogOpen && !expenseDialogRef.current?.open) expenseDialogRef.current?.showModal();
  }, [expenseDialogOpen]);
  const [reportForm, setReportForm] = useState({
    reportKey: "statement" as ReportKey,
    month: String(new Date().getMonth() + 1),
    year: String(currentYear),
    startDate: `${currentYear}-${String(currentDate.getMonth() + 1).padStart(2, "0")}-01`,
    endDate: `${currentYear}-${String(currentDate.getMonth() + 1).padStart(2, "0")}-${String(currentDate.getDate()).padStart(2, "0")}`,
    property: "",
    calculationSource: "reports" as "reports" | "portal"
  });
  const [settingsForm, setSettingsForm] = useState({
    guestyCacheTtlMinutes: "30",
    defaultCleaningCaps: "[]",
    tenNinetyNineBasis: "ownerPayout"
  });
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [propertyForm, setPropertyForm] = useState(emptyPropertyForm);
  const [vendorForm, setVendorForm] = useState(emptyVendorForm);
  const [expenseTypeForm, setExpenseTypeForm] = useState(emptyExpenseTypeForm);
  const [manageExpenseLists, setManageExpenseLists] = useState(false);
  const [reservationProperties, setReservationProperties] = useState<string[]>([]);
  const [currentReport, setCurrentReport] = useState<ReportResponse | null>(null);
  const [generatedSelection, setGeneratedSelection] = useState("");
  const reportSelection = JSON.stringify([isAdmin ? selectedOwnerId : user.ownerId, reportForm]);
  const selectionChanged = Boolean(generatedSelection && generatedSelection !== reportSelection);
  const statementHtml = useMemo(() => ({ __html: currentReport?.html || "" }), [currentReport?.html]);
  const [currentSavedReport, setCurrentSavedReport] = useState<SavedReport | null>(null);
  const [emailDraft, setEmailDraft] = useState<EmailDraft | null>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [statementEdit, setStatementEdit] = useState<StatementEdit | null>(null);
  const [statementLock, setStatementLock] = useState<StatementLockState | null>(null);
  const [modifyOpen, setModifyOpen] = useState(false);
  const [modifyLines, setModifyLines] = useState<{ label: string; amount: string }[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<number, string>>({});
  const [emailConfirm, setEmailConfirm] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchStep, setBatchStep] = useState<"loading" | "preview" | "confirm" | "result" | "error">("preview");
  const [batchError, setBatchError] = useState("");
  const [batchRecipients, setBatchRecipientsState] = useState<BatchRecipient[]>([]);
  const [batchResult, setBatchResult] = useState<Array<{ name: string; email: string; gmailUrl?: string; error?: string; created?: boolean }>>([]);
  const [batchSkipped, setBatchSkipped] = useState<BatchRecipient[]>([]);
  const amountRefs = useRef<Array<HTMLInputElement | null>>([]);
  const reportPreviewRef = useRef<HTMLDivElement | null>(null);
  const reportRequestId = useRef(0);
  const statementScroll = useRef<{ top: number; left: number } | null>(null);
  const [statementRowStatus, setStatementRowStatus] = useState("");
  const propertySettingsRef = useRef<HTMLFormElement | null>(null);

  const visibleOwners = useMemo(() => owners.filter((owner) => !owner.archived && !isAggregateOwner(owner)), [owners]);
  const archivedOwners = owners.filter((owner) => owner.archived && !isAggregateOwner(owner));
  const reportSupportsFullYear = reportForm.reportKey === "income" || reportForm.reportKey === "gri" || reportForm.reportKey === "1099";
  const reportRequiresFullYear = reportForm.reportKey === "1099";
  const reportUsesDateRange = reportForm.reportKey === "splitCleaning";
  const reportSupportsPropertyFilter = reportForm.reportKey === "income" || reportForm.reportKey === "gri";
  const reportRequiresProperty = reportForm.reportKey === "gri";
  const selectedOwner = useMemo(
    () => visibleOwners.find((owner) => owner._id === selectedOwnerId) || visibleOwners[0],
    [visibleOwners, selectedOwnerId]
  );
  const reportPropertyOptions = useMemo(() => {
    const expenseNames = expenses
      .filter((expense) => String(expense.ownerId) === String(selectedOwner?._id || ""))
      .map((expense) => expense.property);
    return reportPropertyChoices(selectedOwner?.properties || [], reservationProperties, expenseNames);
  }, [selectedOwner, reservationProperties, expenses]);
  const ownerSavedReports = useMemo(
    () => savedReports.filter((report) => String(report.ownerId || "") === String(selectedOwner?._id || "")),
    [savedReports, selectedOwner]
  );

  async function loadData() {
    setBusy("load");
    setError("");
    try {
      const [ownerData, expenseData, savedData, propertyData, vendorData, expenseTypeData, settingsData] = await Promise.all([
        api<{ owners: Owner[] }>("/api/owners"),
        api<{ expenses: Expense[] }>("/api/expenses"),
        api<{ savedReports: SavedReport[] }>("/api/saved-reports"),
        api<{ properties: Property[] }>("/api/properties"),
        api<{ vendors: Vendor[] }>("/api/vendors"),
        api<{ expenseTypes: ExpenseTypeOption[] }>("/api/expense-types"),
        api<{ settings: { guestyCacheTtlMinutes: number; defaultCleaningCaps: unknown[]; tenNinetyNineBasis?: string } }>("/api/settings")
      ]);
      const visibleOwnerData = ownerData.owners.filter((owner) => !owner.archived && !isAggregateOwner(owner));
      setOwners(ownerData.owners);
      setExpenses(expenseData.expenses);
      setSavedReports(savedData.savedReports);
      setProperties(propertyData.properties);
      setVendors(vendorData.vendors);
      setExpenseTypes(expenseTypeData.expenseTypes);
      setSettingsForm({
        guestyCacheTtlMinutes: String(settingsData.settings.guestyCacheTtlMinutes || 30),
        defaultCleaningCaps: stringify(settingsData.settings.defaultCleaningCaps),
        tenNinetyNineBasis: settingsData.settings.tenNinetyNineBasis === "grossRents" ? "grossRents" : "ownerPayout"
      });
      if (selectedOwnerId && !visibleOwnerData.some((owner) => owner._id === selectedOwnerId)) setSelectedOwnerId("");
      if (!selectedOwnerId && visibleOwnerData[0]) setSelectedOwnerId(visibleOwnerData[0]._id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load data.");
    } finally {
      setBusy("");
    }
  }

  async function setOwnerArchived(owner: Owner, archived: boolean) {
    setBusy("archive-owner");
    setError("");
    try {
      const { owner: savedOwner } = await api<{ owner: Owner }>(`/api/owners/${owner._id}`, {
        method: "PATCH",
        body: JSON.stringify({ archived })
      });
      setOwners((current) => current.map((item) => item._id === savedOwner._id ? savedOwner : item));
      if (archived) {
        setSelectedOwnerId("");
        setOwnerEditingId("");
        setCurrentReport(null);
        setCurrentSavedReport(null);
        setStatementLock(null);
        setTab("archive");
      }
      flash(archived ? "Owner properties archived." : "Owner properties restored.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update the owner archive.");
    } finally {
      setBusy("");
    }
  }

  useLayoutEffect(() => {
    if (!statementScroll.current) return;
    window.scrollTo({ ...statementScroll.current, behavior: "instant" });
    statementScroll.current = null;
  }, [currentReport]);

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const ownerId = selectedOwner?._id;
    if (!ownerId || (!selectedOwner?.guestyReportUrl && !selectedOwner?.guestyAllPropertiesUrl)) {
      setReservationProperties([]);
      return;
    }
    const controller = new AbortController();
    let active = true;
    const query = ownerReportReservationQuery(currentYear);
    const params = new URLSearchParams({
      ownerId,
      allProperties: "true",
      startDate: query.startDate,
      endDate: query.endDate,
      limit: String(query.limit)
    });
    api<{ rows: Array<{ property?: string }> }>(`/api/guesty/reservations?${params}`, { signal: controller.signal })
      .then((payload) => {
        if (active) setReservationProperties((payload.rows || []).map((row) => row.property || ""));
      })
      .catch((requestError) => {
        if (!active || (requestError instanceof DOMException && requestError.name === "AbortError")) return;
        setReservationProperties([]);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedOwner?._id, selectedOwner?.guestyReportUrl, selectedOwner?.guestyAllPropertiesUrl]);

  useEffect(() => {
    if (reportForm.reportKey !== "gri" || !reportPropertyOptions.length) return;
    if (reportForm.property && reportPropertyOptions.some((name) => sameProperty(name, reportForm.property))) return;
    const nextProperty = reportPropertyOptions[0] || "";
    if (!nextProperty || nextProperty === reportForm.property) return;
    setReportForm((current) => ({ ...current, property: nextProperty }));
  }, [reportForm.reportKey, reportForm.property, reportPropertyOptions]);

  useEffect(() => {
    if (tab !== "owners" || creatingOwner || !selectedOwner?._id || ownerEditingId === selectedOwner._id) return;
    setOwnerEditingId(selectedOwner._id);
    setOwnerForm(ownerToForm(selectedOwner));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, selectedOwner?._id, creatingOwner]);

  useEffect(() => {
    if (tab !== "expenses" || expenseEditingId) return;
    const statementProperty = reportPropertyOptions.includes(reportForm.property) ? reportForm.property : "";
    const nextProperty = statementProperty || (reportPropertyOptions.length === 1 ? reportPropertyOptions[0] : "OWNER");
    setExpenseForm((current) => (current.property === nextProperty ? current : { ...current, property: nextProperty }));
  }, [tab, selectedOwner?._id, reportForm.property, reportPropertyOptions, expenseEditingId]);

  function flash(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 2600);
  }

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  }

  function ownerToForm(owner: Owner) {
    return {
      name: owner.name || "",
      email: owner.email || "",
      type: owner.type || "draft",
      percent: String(storedPmcFraction(owner.percent)),
      splitOwnerPercent: String(owner.splitOwnerPercent || 0),
      salesFeePercent: String(owner.salesFeePercent || 0),
      cleaningFee: String(owner.cleaningFee || 0),
      guestyReportUrl: owner.guestyReportUrl || "",
      guestyAllPropertiesUrl: owner.guestyAllPropertiesUrl || "",
      properties: stringify(owner.properties),
      portalPassword: "",
      recurringCharges: stringify(owner.recurringCharges),
      monthlyRecurringCharges: stringify(owner.monthlyRecurringCharges),
      specificDateRecurringCharges: stringify(owner.specificDateRecurringCharges),
      dateRangeRecurringCharges: stringify(owner.dateRangeRecurringCharges),
      cleaningCaps: stringify(owner.cleaningCaps),
      taxFlags: new Set(Object.entries(owner.taxFlags || {}).filter(([, enabled]) => enabled).map(([flag]) => flag))
    };
  }

  function editOwner(owner: Owner) {
    setCreatingOwner(false);
    setOwnerEditingId(owner._id);
    setOwnerForm(ownerToForm(owner));
    setTab("owners");
  }

  function createOwner() {
    setCreatingOwner(true);
    setOwnerEditingId("");
    setOwnerForm(freshOwnerForm);
    setError("");
    setTab("owners");
  }

  function cancelCreateOwner() {
    setCreatingOwner(false);
    if (selectedOwner) {
      setOwnerEditingId(selectedOwner._id);
      setOwnerForm(ownerToForm(selectedOwner));
    }
  }

  async function saveOwner(event: React.FormEvent) {
    event.preventDefault();
    setBusy("owner");
    setError("");
    setOwnerSaveStatus(null);
    try {
      const taxFlags = Object.fromEntries(Array.from(ownerForm.taxFlags).map((flag) => [flag, true]));
      const body = {
        name: ownerForm.name,
        email: ownerForm.email,
        type: ownerForm.type,
        percent: pmcFractionFromInput(ownerForm.percent),
        splitOwnerPercent: percentPointsFromInput(ownerForm.splitOwnerPercent, "Split owner percent"),
        salesFeePercent: percentPointsFromInput(ownerForm.salesFeePercent, "Sales fee percent"),
        cleaningFee: Number(ownerForm.cleaningFee || 0),
        guestyReportUrl: ownerForm.guestyReportUrl,
        guestyAllPropertiesUrl: ownerForm.guestyAllPropertiesUrl,
        properties: parseArray(ownerForm.properties, "Properties"),
        portalPassword: ownerForm.portalPassword,
        recurringCharges: parseArray(ownerForm.recurringCharges, "Base recurring charges"),
        monthlyRecurringCharges: parseArray(ownerForm.monthlyRecurringCharges, "Monthly recurring charges"),
        specificDateRecurringCharges: parseArray(ownerForm.specificDateRecurringCharges, "Specific date recurring charges"),
        dateRangeRecurringCharges: parseArray(ownerForm.dateRangeRecurringCharges, "Date range recurring charges"),
        cleaningCaps: parseArray(ownerForm.cleaningCaps, "Cleaning caps"),
        taxFlags: ownerForm.type === "payout" ? taxFlags : {}
      };
      const result = await api<{ owner: Owner }>(ownerEditingId ? `/api/owners/${ownerEditingId}` : "/api/owners", {
        method: ownerEditingId ? "PATCH" : "POST",
        body: JSON.stringify(body)
      });
      setCreatingOwner(false);
      setOwnerEditingId(result.owner._id);
      setSelectedOwnerId(result.owner._id);
      setOwnerSaveStatus({ id: result.owner._id, error: false, text: "Owner settings saved." });
      await loadData();
    } catch (err) {
      setOwnerSaveStatus({ id: ownerEditingId, error: true, text: err instanceof Error ? err.message : "Unable to save owner." });
    } finally {
      setBusy("");
    }
  }

  async function deleteOwner(id: string) {
    if (!window.confirm("Delete this owner and their portal login?")) return;
    setBusy("owner-delete");
    try {
      await api(`/api/owners/${id}`, { method: "DELETE" });
      await loadData();
      flash("Owner deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete owner.");
    } finally {
      setBusy("");
    }
  }

  function updateArrayField<T extends Record<string, unknown>>(
    key: OwnerArrayField,
    index: number,
    field: keyof T,
    value: string
  ) {
    const rows = parseFormArray<T>(ownerForm[key]);
    rows[index] = { ...rows[index], [field]: value };
    setOwnerForm({ ...ownerForm, [key]: stringify(rows) });
  }

  function addArrayRow<T extends Record<string, unknown>>(key: OwnerArrayField, row: T) {
    setOwnerForm({ ...ownerForm, [key]: stringify([...parseFormArray<T>(ownerForm[key]), row]) });
  }

  function removeArrayRow<T>(key: OwnerArrayField, index: number) {
    setOwnerForm({ ...ownerForm, [key]: stringify(parseFormArray<T>(ownerForm[key]).filter((_, rowIndex) => rowIndex !== index)) });
  }

  async function uploadInvoice() {
    if (!expenseFile) return expenseForm.invoiceUrl;
    const form = new FormData();
    form.append("file", expenseFile);
    form.append("ownerId", selectedOwnerId);
    const data = await api<{ url: string }>("/api/invoices/upload", { method: "POST", body: form });
    return data.url;
  }

  function closeExpenseDialog() {
    expenseDialogRef.current?.close();
    setExpenseDialogOpen(false);
    setExpenseDialogError("");
    setManageExpenseLists(false);
    setExpenseFile(null);
  }

  function openExpenseDialog() {
    setExpenseEditingId("");
    setExpenseFile(null);
    setExpenseDialogError("");
    setManageExpenseLists(false);
    setExpenseForm({
      ...emptyExpenseForm,
      property: reportPropertyOptions.includes(reportForm.property)
        ? reportForm.property
        : reportPropertyOptions.length === 1 ? reportPropertyOptions[0] : "OWNER",
      month: reportForm.month === "full-year" ? emptyExpenseForm.month : reportForm.month,
      year: reportForm.year
    });
    setExpenseDialogOpen(true);
  }

  async function saveExpense(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedOwnerId) {
      setError("Select an owner before saving an expense.");
      return;
    }
    const refreshStatement = expenseDialogOpen && currentReport && !selectionChanged &&
      reportForm.reportKey === "statement" && !statementLock?.locked &&
      (reportForm.month === "full-year" || reportForm.month === expenseForm.month) &&
      reportForm.year === expenseForm.year;
    setBusy("expense");
    setError("");
    setExpenseDialogError("");
    try {
      const invoice = await uploadInvoice();
      await api(expenseEditingId ? `/api/expenses/${expenseEditingId}` : "/api/expenses", {
        method: expenseEditingId ? "PATCH" : "POST",
        body: JSON.stringify({
          ownerId: selectedOwnerId,
          property: expenseForm.property,
          type: expenseForm.type,
          vendor: expenseForm.vendor,
          amount: Number(expenseForm.amount || 0),
          notes: expenseForm.notes,
          invoiceUrl: invoice,
          month: Number(expenseForm.month),
          year: Number(expenseForm.year)
        })
      });
      setExpenseEditingId("");
      setExpenseForm(emptyExpenseForm);
      setExpenseFile(null);
      if (expenseDialogOpen) closeExpenseDialog();
      await loadData();
      if (refreshStatement && !(await runReport({ preservePosition: true }))) return;
      flash(expenseEditingId ? "Expense updated." : "Expense saved.");
    } catch (err) {
      (expenseDialogOpen ? setExpenseDialogError : setError)(err instanceof Error ? err.message : "Unable to save expense.");
    } finally {
      setBusy("");
    }
  }

  function editExpense(expense: Expense) {
    setExpenseEditingId(expense._id);
    setExpenseForm({
      property: expense.property || "",
      type: expense.type || "",
      vendor: expense.vendor || "",
      amount: String(expense.amount ?? ""),
      notes: expense.notes || "",
      invoiceUrl: expense.invoiceUrl || "",
      month: String(expense.month || new Date().getMonth() + 1),
      year: String(expense.year || currentYear)
    });
    setExpenseFile(null);
  }

  function openInvoice(url?: string) {
    const text = String(url || "").trim();
    if (!text) {
      setError("No invoice link is saved for this expense.");
      return;
    }
    try {
      const parsed = new URL(text, window.location.origin);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("Invalid invoice link.");
      window.open(parsed.toString(), "_blank", "noopener,noreferrer");
    } catch {
      setError("This invoice link is invalid. Edit the expense and replace the invoice.");
    }
  }

  async function deleteExpense(id: string) {
    if (!window.confirm("Delete this expense?")) return;
    try {
      await api(`/api/expenses/${id}`, { method: "DELETE" });
      await loadData();
      flash("Expense deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete expense.");
    }
  }

  async function generateReport(event: React.FormEvent) {
    event.preventDefault();
    await runReport();
  }

  async function runReport(overrides?: { reportKey?: ReportKey; month?: string; preservePosition?: boolean }) {
    const requestId = ++reportRequestId.current;
    const reportKey = overrides?.reportKey || reportForm.reportKey;
    const monthField = overrides?.month || reportForm.month;
    if (overrides) {
      setReportForm((current) => ({
        ...current,
        reportKey,
        month: monthField
      }));
    }
    setBusy("report");
    setError("");
    setEmailConfirm(false);
    if (!overrides?.preservePosition) {
      setModifyOpen(false);
      setStatementRowStatus("");
    }
    try {
      const month = monthField === "full-year" ? undefined : Number(monthField);
      const { startDate, endDate, ...form } = reportForm;
      const body = {
        ...form,
        reportKey,
        ...(reportKey === "splitCleaning" ? { startDate, endDate } : {}),
        ownerId: isAdmin ? selectedOwnerId : user.ownerId,
        month: reportKey === "splitCleaning" ? undefined : month,
        year: Number(reportForm.year)
      };
      const data = await api<{
        report: ReportResponse;
        locked?: boolean;
        previouslySent?: boolean;
        sentShareId?: string;
        sentAt?: string;
        lockedAt?: string;
        shareId?: string;
        recurring?: { label: string; amount: number }[];
      }>("/api/reports", {
        method: "POST",
        body: JSON.stringify(body)
      });
      if (requestId !== reportRequestId.current) return false;
      statementScroll.current = { top: window.scrollY, left: window.scrollX };
      setCurrentSavedReport(null);
      setGeneratedSelection(JSON.stringify([isAdmin ? selectedOwnerId : user.ownerId, { ...reportForm, reportKey, month: monthField }]));
      setCurrentReport(data.report);
      if (reportKey === "statement" && month) {
        setStatementLock({
          ownerId: isAdmin ? selectedOwnerId : user.ownerId || "",
          year: Number(reportForm.year),
          month,
          locked: Boolean(data.locked),
          previouslySent: Boolean(data.previouslySent),
          sentShareId: data.sentShareId || "",
          sentAt: data.sentAt || "",
          lockedAt: data.lockedAt || "",
          shareId: data.shareId || "",
          recurring: data.recurring || []
        });
        setUnlockOpen(false);
      } else {
        setStatementLock(null);
      }
      return true;
    } catch (err) {
      if (requestId === reportRequestId.current) {
        setError(err instanceof Error ? err.message : "Unable to generate report.");
      }
      return false;
    } finally {
      if (requestId === reportRequestId.current) setBusy("");
    }
  }

  function moneyToNumber(value: string) {
    return Number(value.replace(/[^0-9.-]/g, "")) || 0;
  }

  function dateInputValue(value: string) {
    const text = value.trim();
    const usDate = text.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
    if (usDate) return `${usDate[3]}-${usDate[1].padStart(2, "0")}-${usDate[2].padStart(2, "0")}`;
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
  }

  function calculatedReservationValues(netAccommodation: number, current: Record<string, string>) {
    if (!selectedOwner) return current;
    const pmcRate = selectedOwner.type === "split"
      ? 1 - Number(selectedOwner.splitOwnerPercent || 0) / 100
      : storedPmcFraction(selectedOwner.percent);
    const pmc = netAccommodation * pmcRate;
    const ownerPayout = selectedOwner.type === "split"
      ? netAccommodation * (Number(selectedOwner.splitOwnerPercent || 0) / 100)
      : netAccommodation - pmc;
    const next: Record<string, string> = {
      ...current,
      pmc: pmc.toFixed(2),
      ownerPayout: ownerPayout.toFixed(2)
    };
    if ("amountDue" in current) {
      next.amountDue = (
        pmc +
        moneyToNumber(current.cleaningFee || "0") +
        moneyToNumber(current.vrboWebsiteFee || "0")
      ).toFixed(2);
    }
    return next;
  }

  function openMissingReservation() {
    const property = reportForm.property || selectedOwner?.properties?.[0] || "";
    const identityFields: StatementEdit["fields"] = [
      { key: "property", label: "Property", type: "text" },
      { key: "reservationCode", label: "Reservation Code", type: "text" },
      { key: "guestName", label: "Guest Name", type: "text" },
      { key: "checkIn", label: "Check In", type: "date" },
      { key: "checkOut", label: "Check Out", type: "date" },
      { key: "nights", label: "Nights", type: "number" }
    ];
    const amountFields: StatementEdit["fields"] = selectedOwner?.type === "draft"
      ? [
          { key: "grossPayout", label: "Gross Payout", type: "number" },
          { key: "cleaningFee", label: "Cleaning Fee", type: "number" },
          { key: "netAcc", label: "Net Accommodation", type: "number" },
          { key: "vrboWebsiteFee", label: "VRBO/Website Fee", type: "number" },
          { key: "pmc", label: "PMC", type: "number" },
          { key: "amountDue", label: "Amount Due", type: "number" }
        ]
      : [
          { key: "netAcc", label: "Net Accommodation", type: "number" },
          { key: "pmc", label: "PMC", type: "number" },
          { key: "ownerPayout", label: "Owner Payout", type: "number" },
          { key: "expectedPayout", label: "Expected Payout", type: "date" }
        ];
    const fields = [...identityFields, ...amountFields];
    const values: Record<string, string> = {
      property,
      reservationCode: "",
      guestName: "",
      checkIn: "",
      checkOut: "",
      nights: "0",
      netAcc: "0",
      pmc: "0.00"
    };
    if (selectedOwner?.type === "draft") {
      Object.assign(values, { grossPayout: "0", cleaningFee: "0", vrboWebsiteFee: "0", amountDue: "0.00" });
    } else {
      Object.assign(values, { ownerPayout: "0.00", expectedPayout: "" });
    }
    setStatementEdit({
      kind: "reservation",
      id: `manual-${Date.now()}`,
      isOwnerStay: false,
      isNew: true,
      fields,
      values,
      originalValues: { ...values }
    });
  }

  function fieldKey(label: string) {
    const normalized = label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const map: Record<string, string> = {
      "reservation code": "reservationCode",
      guest: "guestName",
      "guest name": "guestName",
      property: "property",
      "check in": "checkIn",
      "check out": "checkOut",
      nights: "nights",
      source: "source",
      gross: "grossPayout",
      "gross payout": "grossPayout",
      "cleaning fee": "cleaningFee",
      cleaning: "cleaningFee",
      "net acc": "netAcc",
      "net accommodation": "netAcc",
      "vrbo website fee": "vrboWebsiteFee",
      pmc: "pmc",
      "owner payout": "ownerPayout",
      "expected payout": "expectedPayout",
      "amount due": "amountDue",
      "owner stay": "ownerStay",
      type: "type",
      note: "notes",
      vendor: "vendor",
      amount: "amount",
      period: "period",
      invoice: "invoiceUrl"
    };
    return map[normalized] || normalized.replace(/ ([a-z0-9])/g, (_, char: string) => char.toUpperCase());
  }

  function fieldType(key: string, label: string): "text" | "number" | "date" {
    if (["checkIn", "checkOut", "expectedPayout"].includes(key) || label.toLowerCase().includes("date")) return "date";
    if (
      ["nights", "grossPayout", "cleaningFee", "netAcc", "vrboWebsiteFee", "pmc", "ownerPayout", "amountDue", "ownerStay", "amount"].includes(key)
    ) {
      return "number";
    }
    return "text";
  }

  function printLink(savedReport: SavedReport) {
    return `${window.location.origin}/print/${savedReport.shareId}`;
  }

  function nextTransferDate() {
    const month = reportForm.month === "full-year" ? 12 : Number(reportForm.month);
    const year = Number(reportForm.year);
    const date = new Date(year, month, 5);
    return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  }

  async function ensureSavedReport() {
    if (currentSavedReport?.htmlSnapshot && currentSavedReport.htmlSnapshot === currentReport?.html && currentSavedReport.reportKey === reportForm.reportKey) {
      return currentSavedReport;
    }
    return saveReport();
  }

  function permanentShareId() {
    if (!statementLock?.locked || !statementLock.shareId) return "";
    if (selectionChanged) return statementLock.shareId;
    if (reportForm.reportKey !== "statement" || reportForm.month === "full-year") return "";
    const ownerId = isAdmin ? selectedOwnerId : user.ownerId || "";
    if (statementLock.ownerId !== ownerId) return "";
    if (statementLock.year !== Number(reportForm.year) || statementLock.month !== Number(reportForm.month)) return "";
    return statementLock.shareId;
  }

  function statementMatches() {
    if (!statementLock || reportForm.reportKey !== "statement" || reportForm.month === "full-year") return false;
    const ownerId = isAdmin ? selectedOwnerId : user.ownerId || "";
    return statementLock.ownerId === ownerId && statementLock.year === Number(reportForm.year) && statementLock.month === Number(reportForm.month);
  }

  function ownerShortName(name?: string) {
    const text = (name || "the owner").trim();
    const parts = text.split(" - ");
    return parts.length > 1 ? parts[parts.length - 1].trim() : text;
  }

  function formatDay(value: string) {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function amountError(value: string) {
    return value.trim() !== "" && Number.isFinite(Number(value)) ? "" : "Enter an amount, like 150";
  }

  async function downloadPdf() {
    try {
      setBusy("pdf");
      const shareId = permanentShareId() || (await ensureSavedReport())?.shareId;
      if (!shareId) return;
      const link = document.createElement("a");
      link.href = `/api/reports/pdf/${shareId}`;
      link.download = `${currentReport?.title || "ocean-vacations-report"}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to prepare PDF.");
    } finally {
      setBusy("");
    }
  }

  async function printPdf() {
    try {
      setBusy("print");
      const shareId = permanentShareId();
      if (shareId) {
        window.open(`${window.location.origin}/print/${shareId}?print=1`, "_blank", "noopener,noreferrer");
        return;
      }
      const saved = await ensureSavedReport();
      if (!saved) return;
      window.open(`${printLink(saved)}?print=1`, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to prepare print view.");
    } finally {
      setBusy("");
    }
  }

  async function unlockStatement(event: React.FormEvent) {
    event.preventDefault();
    if (!statementLock?.locked) return;
    try {
      setBusy("unlock");
      setError("");
      await api("/api/locked-statements/unlock", {
        method: "POST",
        body: JSON.stringify({
          ownerId: statementLock.ownerId,
          year: statementLock.year,
          month: statementLock.month,
          confirmSent: true
        })
      });
      setUnlockOpen(false);
      setModifyOpen(false);
      if (await runReport({ preservePosition: true })) {
        flash("Statement unlocked. The sent link is unchanged. Approve it again to lock the new snapshot.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to unlock this statement.");
    } finally {
      setBusy("");
    }
  }

  async function download1099(format: "pdf" | "xlsx") {
    try {
      setBusy(`1099-${format}`);
      setError("");
      const ownerId = isAdmin ? selectedOwnerId : user.ownerId || "";
      const response = await fetch(`/api/ten-ninety-nine?year=${reportForm.year}${ownerId ? `&ownerId=${encodeURIComponent(ownerId)}` : ""}&format=${format}`);
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Unable to download the 1099.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `1099-${reportForm.year}.${format === "pdf" ? "pdf" : "xlsx"}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to download the 1099.");
    } finally {
      setBusy("");
    }
  }

  async function showAllOwners1099() {
    try {
      setBusy("1099-all");
      setError("");
      const data = await api<{ html: string; report: { year: number } }>(`/api/ten-ninety-nine?year=${reportForm.year}`);
      setGeneratedSelection("");
      setCurrentReport({
        title: `${reportForm.year} 1099 Report`,
        periodLabel: String(reportForm.year),
        html: data.html,
        summary: {}
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load the 1099.");
    } finally {
      setBusy("");
    }
  }

  function openModify() {
    if (!statementLock) return;
    setError("");
    setFieldErrors({});
    setEmailConfirm(false);
    setModifyLines(
      statementLock.recurring.length
        ? statementLock.recurring.map((line) => ({ label: line.label, amount: String(line.amount) }))
        : [{ label: "", amount: "0" }]
    );
    setModifyOpen(true);
  }

  async function saveModification(event: React.FormEvent) {
    event.preventDefault();
    if (!statementLock?.locked) return;
    const errors: Record<number, string> = {};
    modifyLines.forEach((line, index) => {
      if (!line.label.trim()) return;
      const message = amountError(line.amount);
      if (message) errors[index] = message;
    });
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      const first = Number(Object.keys(errors)[0]);
      amountRefs.current[first]?.focus();
      return;
    }
    setFieldErrors({});
    const recurring = modifyLines
      .map((line) => ({ label: line.label.trim(), amount: Number(line.amount) }))
      .filter((line) => line.label);
    try {
      setBusy("modify");
      setError("");
      const data = await api<LockResponse>("/api/locked-statements/modify", {
        method: "POST",
        body: JSON.stringify({
          ownerId: statementLock.ownerId,
          year: statementLock.year,
          month: statementLock.month,
          recurring
        })
      });
      statementScroll.current = { top: window.scrollY, left: window.scrollX };
      setCurrentReport(data.report);
      setStatementLock({
        ...statementLock,
        locked: true,
        lockedAt: data.lockedAt || statementLock.lockedAt,
        shareId: data.shareId,
        recurring: data.recurring || recurring
      });
      setModifyOpen(false);
      flash("Statement updated and locked again. The same link now shows this version.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to modify this statement.");
    } finally {
      setBusy("");
    }
  }

  function emailButtonLabel() {
    if (reportForm.reportKey === "statement" && reportForm.month !== "full-year") {
      return permanentShareId() ? "Resend to owner" : "Email owner";
    }
    return "Email owner";
  }

  async function openEmailClient() {
    const monthlyDraft = isAdmin && reportForm.reportKey === "statement" && reportForm.month !== "full-year" && !permanentShareId();
    if (monthlyDraft) {
      setEmailConfirm(true);
      setModifyOpen(false);
      return;
    }
    await sendOwnerEmail();
  }

  async function sendOwnerEmail() {
    try {
      setBusy("email");
      setEmailConfirm(false);
      const monthlyStatement = isAdmin && reportForm.reportKey === "statement" && reportForm.month !== "full-year";
      let shareId = permanentShareId();
      let periodLabel = currentReport?.periodLabel;
      if (!shareId && monthlyStatement) {
        const data = await api<LockResponse>("/api/locked-statements", {
          method: "POST",
          body: JSON.stringify({
            ownerId: selectedOwnerId,
            year: Number(reportForm.year),
            month: Number(reportForm.month)
          })
        });
        shareId = data.shareId;
        periodLabel = data.report.periodLabel;
        statementScroll.current = { top: window.scrollY, left: window.scrollX };
        setCurrentReport(data.report);
        setStatementLock({
          ownerId: selectedOwnerId,
          year: Number(reportForm.year),
          month: Number(reportForm.month),
          locked: true,
          lockedAt: data.lockedAt || new Date().toISOString(),
          shareId: data.shareId,
          recurring: data.recurring || []
        });
        setModifyOpen(false);
        flash(data.created ? "Final statement saved. This link is now locked." : "This month is already final. The email uses the same link.");
      }
      const link = shareId
        ? `${window.location.origin}/share/${shareId}`
        : printLink(await ensureSavedReport().then((saved) => {
            if (!saved) throw new Error("Unable to prepare email.");
            return saved;
          }));
      const ownerEmail = selectedOwner?.email || "";
      setEmailDraft({
        to: ownerEmail,
        subject: `Your Ocean Vacations ${reportForm.reportKey === "splitCleaning" ? "Cleaning Fee Report" : "Statement"} is Ready`,
        message: reportForm.reportKey === "splitCleaning"
          ? `Hi,\n\nHere is your cleaning-fee report for ${currentReport?.periodLabel || `${reportForm.startDate} - ${reportForm.endDate}`}.\n\nThank you,\nOcean Vacations.`
          : `Hi,\n\nHere is your statement for ${periodLabel || currentReport?.periodLabel || (reportForm.month === "full-year" ? reportForm.year : `${months[Number(reportForm.month) - 1]} ${reportForm.year}`)}.\nThe transfer will be processed on ${nextTransferDate()}.\n\nThank you,\nOcean Vacations.`,
        reportLink: link
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to prepare email.");
    } finally {
      setBusy("");
    }
  }

  const batchMonth = reportForm.month !== "full-year" ? Number(reportForm.month) : 0;
  const batchMonthLabel = batchMonth ? months[batchMonth - 1] : "";

  async function openBatchEmail() {
    if (!batchMonth) return;
    setBusy("batch-email");
    setBatchError("");
    setBatchResult([]);
    setBatchSkipped([]);
    setBatchStep("loading");
    setBatchOpen(true);
    try {
      const data = await api<{ recipients: BatchRecipient[] }>(`/api/owner-batch?month=${batchMonth}&year=${reportForm.year}`);
      setBatchRecipientsState(data.recipients);
      setBatchStep(data.recipients.length ? "preview" : "preview");
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : "Unable to load owners.");
      setBatchStep("error");
    } finally {
      setBusy("");
    }
  }

  async function confirmBatchEmail() {
    if (!batchMonth) return;
    setBusy("batch-email");
    setError("");
    try {
      const data = await api<{
        locked: Array<{ name: string; email: string; gmailUrl?: string; error?: string; created?: boolean }>;
        skipped: BatchRecipient[];
      }>("/api/owner-batch", {
        method: "POST",
        body: JSON.stringify({ month: batchMonth, year: Number(reportForm.year), action: "email" })
      });
      setBatchResult(data.locked);
      setBatchSkipped(data.skipped);
      setBatchStep("result");
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : "Unable to lock the statements.");
      setBatchStep("error");
    } finally {
      setBusy("");
    }
  }

  function printAllOwners() {
    if (!batchMonth) return;
    window.open(`/print/batch?month=${batchMonth}&year=${reportForm.year}`, "_blank", "noopener,noreferrer");
  }

  function sendEmailDraft() {
    if (!emailDraft) return;
    const body = `${emailDraft.message}\n\nReport link:\n${emailDraft.reportLink}`;
    const params = new URLSearchParams({
      view: "cm",
      fs: "1",
      to: emailDraft.to,
      su: emailDraft.subject,
      body
    });
    const gmailUrl = `https://mail.google.com/mail/?${params.toString()}`;
    window.location.assign(gmailUrl);
    setEmailDraft(null);
  }

  async function handleStatementTableAction(event: MouseEvent | React.MouseEvent<HTMLDivElement>) {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-report-action]");
    if (!button || reportForm.reportKey !== "statement") return;
    event.preventDefault();
    event.stopPropagation();

    const ownerId = isAdmin ? selectedOwnerId : user.ownerId;
    if (!ownerId) return;
    const kind = button.dataset.reportKind || "";
    const id = button.dataset.reportId || "";
    const action = button.dataset.reportAction || "";
    const row = button.closest("tr");
    const table = button.closest("table");
    const headers = Array.from(table?.querySelectorAll("th") || [])
      .map((cell) => cell.textContent?.trim() || "")
      .filter((label) => label && label !== "Actions");
    const cells = Array.from(row?.querySelectorAll("td") || [])
      .slice(0, headers.length)
      .map((cell) => cell.textContent?.trim() || "");
    const fields = headers.map((label) => {
      const key = fieldKey(label);
      return { key, label, type: fieldType(key, label) };
    });
    const values = fields.reduce<Record<string, string>>((acc, field, index) => {
      acc[field.key] = cells[index] || "";
      return acc;
    }, {});

    try {
      if (action === "delete") {
        if (!window.confirm(kind === "recurring" ? "Remove this charge from this statement month?" : "Delete this row from MongoDB?")) return;
        await api("/api/statement-items", {
          method: "DELETE",
          body: JSON.stringify({ ownerId, kind, id })
        });
      } else {
        const isOwnerStay = Boolean(button.closest("table")?.querySelector("th:nth-child(4)")?.textContent?.includes("Owner Stay"));
        const normalizedValues = fields.reduce<Record<string, string>>((acc, field) => {
          acc[field.key] = field.type === "date" ? dateInputValue(values[field.key] || "") : values[field.key] || "";
          return acc;
        }, {});
        setStatementEdit({ kind, id, isOwnerStay, fields, values: normalizedValues, originalValues: { ...normalizedValues } });
        return;
      }
      await loadData();
      if (await runReport({ preservePosition: true })) setStatementRowStatus("Statement row updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update statement row.");
    }
  }

  useEffect(() => {
    const node = reportPreviewRef.current;
    if (!node) return;
    const listener = (event: MouseEvent) => {
      const openMonth = (event.target as HTMLElement).closest<HTMLAnchorElement>("[data-open-statement-month]");
      if (openMonth) {
        event.preventDefault();
        const month = openMonth.dataset.openStatementMonth || "";
        void runReport({ reportKey: "statement", month });
        return;
      }
      if (reportForm.reportKey !== "statement") return;
      void handleStatementTableAction(event);
    };
    node.addEventListener("click", listener, true);
    return () => node.removeEventListener("click", listener, true);
  });

  async function saveStatementEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!statementEdit) return;
    const ownerId = isAdmin ? selectedOwnerId : user.ownerId;
    if (!ownerId) return;

    const values: Record<string, string | number> = { ...statementEdit.values };
    if (statementEdit.kind === "reservation") {
      const accommodationChanged =
        moneyToNumber(String(values.netAcc || "0")) !== moneyToNumber(statementEdit.originalValues.netAcc || "0");
      if (values.nights !== undefined) values.nights = Number(values.nights) || 0;
      for (const key of ["grossPayout", "cleaningFee", "netAcc", "vrboWebsiteFee", "pmc", "ownerPayout", "amountDue", "ownerStay"]) {
        if (values[key] !== undefined) values[key] = moneyToNumber(String(values[key] || "0"));
      }
      if (accommodationChanged || statementEdit.isNew) {
        values.autoRecalculate = 1;
        delete values.pmc;
        delete values.ownerPayout;
        delete values.amountDue;
      }
    } else {
      if (values.amount !== undefined) values.amount = moneyToNumber(String(values.amount || "0"));
      if (statementEdit.kind === "recurring") {
        delete values.property;
        delete values.vendor;
        delete values.invoiceUrl;
      }
    }

    try {
      const itemId = statementEdit.isNew && typeof values.reservationCode === "string"
        ? values.reservationCode.trim()
        : statementEdit.id;
      await api("/api/statement-items", {
        method: statementEdit.isNew ? "POST" : "PATCH",
        body: JSON.stringify({ ownerId, kind: statementEdit.kind, id: itemId, values })
      });
      setStatementEdit(null);
      await loadData();
      if (await runReport({ preservePosition: true })) setStatementRowStatus("Statement row updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update statement row.");
    }
  }

  async function saveReport() {
    if (!currentReport) return null;
    setBusy("save-report");
    setError("");
    try {
      const data = await api<SavedReportResponse>("/api/reports/save", {
        method: "POST",
        body: JSON.stringify({
          ownerId: isAdmin ? selectedOwnerId || null : user.ownerId,
          reportKey: reportForm.reportKey,
          reportTitle: currentReport.title,
          periodLabel: currentReport.periodLabel,
          htmlSnapshot: currentReport.html
        })
      });
      setCurrentSavedReport(data.savedReport);
      await loadData();
      flash("Snapshot saved.");
      return data.savedReport;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save report.");
      return null;
    } finally {
      setBusy("");
    }
  }

  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    setBusy("settings");
    setError("");
    try {
      await api("/api/settings", {
        method: "PATCH",
        body: JSON.stringify({
          guestyCacheTtlMinutes: Number(settingsForm.guestyCacheTtlMinutes),
          defaultCleaningCaps: parseArray(settingsForm.defaultCleaningCaps, "Default cleaning caps"),
          tenNinetyNineBasis: settingsForm.tenNinetyNineBasis === "grossRents" ? "grossRents" : "ownerPayout"
        })
      });
      flash("Settings saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save settings.");
    } finally {
      setBusy("");
    }
  }

  async function saveProperty(event: React.FormEvent) {
    event.preventDefault();
    setBusy("property");
    try {
      const flags = Object.fromEntries(Array.from(propertyForm.taxFlags).map((flag) => [flag, true]));
      await api(propertyEditingId ? `/api/properties/${propertyEditingId}` : "/api/properties", {
        method: propertyEditingId ? "PATCH" : "POST",
        body: JSON.stringify({
          name: propertyForm.name,
          reportAddress: propertyForm.reportAddress,
          street: propertyForm.street,
          city: propertyForm.city,
          state: propertyForm.state,
          postalCode: propertyForm.postalCode,
          managedFrom: propertyForm.managedFrom,
          managedTo: propertyForm.managedTo,
          jurisdictionId: propertyForm.jurisdictionId,
          municipality: propertyForm.municipality,
          excludeFromTaxReport: propertyForm.excludeFromTaxReport,
          taxFlags: flags
        })
      });
      setPropertyEditingId("");
      setPropertyForm(emptyPropertyForm);
      await loadData();
      flash(propertyEditingId ? "Property updated." : "Property saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save property.");
    } finally {
      setBusy("");
    }
  }

  function loadPropertySettings(propertyName: string) {
    const property = properties.find((item) => item.name === propertyName);
    if (!property) return;
    setPropertyEditingId(property._id);
    setPropertyForm({
      name: property.name,
      reportAddress: property.reportAddress || "",
      street: property.street || "",
      city: property.city || "",
      state: property.state || "",
      postalCode: property.postalCode || "",
      managedFrom: property.managedFrom || "",
      managedTo: property.managedTo || "",
      jurisdictionId: property.jurisdictionId || "",
      municipality: property.municipality || "",
      excludeFromTaxReport: Boolean(property.excludeFromTaxReport),
      taxFlags: new Set(Object.entries(property.taxFlags || {}).filter(([, enabled]) => enabled).map(([flag]) => flag))
    });
  }

  async function deleteProperty(id: string) {
    if (!window.confirm("Delete this property?")) return;
    setBusy("property-delete");
    setError("");
    try {
      await api(`/api/properties/${id}`, { method: "DELETE" });
      if (propertyEditingId === id) {
        setPropertyEditingId("");
        setPropertyForm(emptyPropertyForm);
      }
      await loadData();
      flash("Property deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete property.");
    } finally {
      setBusy("");
    }
  }

  function openTaxSettings(propertyName = "") {
    setTab("taxSettings");
    if (propertyName) loadPropertySettings(propertyName);
    window.setTimeout(() => propertySettingsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  }

  async function saveVendor(event: React.FormEvent) {
    event.preventDefault();
    setBusy("vendor");
    try {
      const wasEditing = Boolean(vendorEditingId);
      const data = await api<{ vendor: Vendor }>(vendorEditingId ? `/api/vendors/${vendorEditingId}` : "/api/vendors", {
        method: vendorEditingId ? "PATCH" : "POST",
        body: JSON.stringify(vendorForm)
      });
      if (manageExpenseLists) setExpenseForm((current) => ({ ...current, vendor: data.vendor.name }));
      setVendorEditingId("");
      setVendorForm(emptyVendorForm);
      await loadData();
      flash(wasEditing ? "Vendor updated." : "Vendor saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save vendor.");
    } finally {
      setBusy("");
    }
  }

  function editVendor(vendor: Vendor) {
    setVendorEditingId(vendor._id);
    setVendorForm({ name: vendor.name || "", phone: vendor.phone || "" });
  }

  async function deleteVendor(id: string) {
    if (!window.confirm("Delete this vendor?")) return;
    setBusy("vendor-delete");
    setError("");
    try {
      const deletedVendor = vendors.find((vendor) => vendor._id === id);
      await api(`/api/vendors/${id}`, { method: "DELETE" });
      if (deletedVendor?.name === expenseForm.vendor) setExpenseForm((current) => ({ ...current, vendor: "" }));
      if (vendorEditingId === id) {
        setVendorEditingId("");
        setVendorForm(emptyVendorForm);
      }
      await loadData();
      flash("Vendor deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete vendor.");
    } finally {
      setBusy("");
    }
  }

  async function saveExpenseType(event: React.FormEvent) {
    event.preventDefault();
    setBusy("expense-type");
    setError("");
    try {
      const wasEditing = Boolean(expenseTypeEditingId);
      const data = await api<{ expenseType: ExpenseTypeOption }>(
        expenseTypeEditingId ? `/api/expense-types/${expenseTypeEditingId}` : "/api/expense-types",
        {
          method: expenseTypeEditingId ? "PATCH" : "POST",
          body: JSON.stringify(expenseTypeForm)
        }
      );
      setExpenseForm((current) => ({ ...current, type: data.expenseType.name }));
      setExpenseTypeEditingId("");
      setExpenseTypeForm(emptyExpenseTypeForm);
      await loadData();
      flash(wasEditing ? "Expense type updated." : "Expense type saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save expense type.");
    } finally {
      setBusy("");
    }
  }

  function editExpenseType(expenseType: ExpenseTypeOption) {
    setExpenseTypeEditingId(expenseType._id);
    setExpenseTypeForm({ name: expenseType.name });
    setManageExpenseLists(true);
  }

  async function deleteExpenseType(id: string) {
    if (!window.confirm("Delete this expense type? Existing expenses will keep their saved type.")) return;
    setBusy("expense-type-delete");
    setError("");
    try {
      const deletedType = expenseTypes.find((expenseType) => expenseType._id === id);
      await api(`/api/expense-types/${id}`, { method: "DELETE" });
      if (deletedType?.name === expenseForm.type) setExpenseForm((current) => ({ ...current, type: "" }));
      if (expenseTypeEditingId === id) {
        setExpenseTypeEditingId("");
        setExpenseTypeForm(emptyExpenseTypeForm);
      }
      await loadData();
      flash("Expense type deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete expense type.");
    } finally {
      setBusy("");
    }
  }

  async function deleteSavedReport(shareId: string) {
    if (!window.confirm("Delete this saved report?")) return;
    setBusy("saved-delete");
    setError("");
    try {
      await api(`/api/saved-reports/${shareId}`, { method: "DELETE" });
      setSavedReports((current) => current.filter((report) => report.shareId !== shareId));
      flash("Saved report deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete saved report.");
    } finally {
      setBusy("");
    }
  }

  const ownerExpenses = expenses
    .filter(
      (expense) =>
        (!selectedOwnerId || expense.ownerId === selectedOwnerId) &&
        expense.property === expenseForm.property &&
        expense.month === Number(expenseForm.month) &&
        expense.year === Number(expenseForm.year)
    )
    .sort((a, b) => a.property.localeCompare(b.property) || a.type.localeCompare(b.type));
  const reportIsAdminOnly = ["summary", "allOwnersTax"].includes(reportForm.reportKey);
  const expenseTypeEditor = (
    <section>
      <div className="charge-heading">
        <strong>Types</strong>
        <button
          className="secondary-action small"
          type="button"
          onClick={() => {
            setExpenseTypeEditingId("");
            setExpenseTypeForm(emptyExpenseTypeForm);
          }}
        >
          <Plus size={16} />
          Add new
        </button>
      </div>
      <div className="lookup-editor-row">
        <input
          value={expenseTypeForm.name}
          onChange={(event) => setExpenseTypeForm({ name: event.target.value })}
          placeholder="Type name"
        />
        <button className="secondary-action small" type="button" onClick={saveExpenseType} disabled={!expenseTypeForm.name.trim() || busy === "expense-type"}>
          <Save size={16} />
          {expenseTypeEditingId ? "Update" : "Add"}
        </button>
      </div>
      <div className="lookup-list">
        {expenseTypes.map((expenseType) => (
          <div key={expenseType._id}>
            <span>{expenseType.name}</span>
            <div className="card-actions">
              <button className="icon-button" type="button" onClick={() => editExpenseType(expenseType)} title="Edit type">
                <Pencil size={16} />
              </button>
              <button className="icon-button danger" type="button" onClick={() => deleteExpenseType(expenseType._id)} title="Delete type">
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );

  function renderExpenseForm(inDialog = false) {
    return (
      <form className="editor-panel compact" onSubmit={saveExpense}>
        <div className="panel-heading">
          <CircleDollarSign size={20} />
          <h2 id={inDialog ? "statement-expense-title" : undefined}>{expenseEditingId ? "Edit Expense" : "Add Expense"}</h2>
          {inDialog && <button className="icon-button panel-heading-action" type="button" aria-label="Close expense form" disabled={busy === "expense"} onClick={closeExpenseDialog}><X size={18} /></button>}
        </div>
        <div className="form-grid">
          <label>
            Apply expense to
            <select value={expenseForm.property} onChange={(event) => setExpenseForm({ ...expenseForm, property: event.target.value })} required>
              <option value="OWNER">Owner-level expense</option>
              {reportPropertyOptions.map((property) => (
                <option value={property} key={property}>
                  {property}
                </option>
              ))}
            </select>
          </label>
          <label>
            Type
            <select
              value={expenseForm.type}
              onChange={(event) => {
                if (event.target.value === "__add_new__") {
                  setExpenseTypeEditingId("");
                  setExpenseTypeForm(emptyExpenseTypeForm);
                  setManageExpenseLists(true);
                  return;
                }
                setExpenseForm({ ...expenseForm, type: event.target.value });
              }}
              required
            >
              <option value="">Select type</option>
              {expenseTypes.map((expenseType) => (
                <option value={expenseType.name} key={expenseType._id}>
                  {expenseType.name}
                </option>
              ))}
              <option value="__add_new__">+ Add new type</option>
            </select>
          </label>
          <label>
            Vendor
            <select
              value={expenseForm.vendor}
              onChange={(event) => {
                if (event.target.value === "__add_new__") {
                  setVendorEditingId("");
                  setVendorForm(emptyVendorForm);
                  setManageExpenseLists(true);
                  return;
                }
                setExpenseForm({ ...expenseForm, vendor: event.target.value });
              }}
            >
              <option value="">Select vendor</option>
              {vendors.map((vendor) => (
                <option value={vendor.name} key={vendor._id}>
                  {vendor.name}
                </option>
              ))}
              <option value="__add_new__">+ Add new vendor</option>
            </select>
          </label>
          <label>
            Amount
            <input value={expenseForm.amount} onChange={(event) => setExpenseForm({ ...expenseForm, amount: event.target.value })} inputMode="decimal" required />
          </label>
          <label>
            Month
            <select value={expenseForm.month} onChange={(event) => setExpenseForm({ ...expenseForm, month: event.target.value })}>
              {months.map((month, index) => (
                <option key={month} value={index + 1}>
                  {month}
                </option>
              ))}
            </select>
          </label>
          <label>
            Year
            <input value={expenseForm.year} onChange={(event) => setExpenseForm({ ...expenseForm, year: event.target.value })} inputMode="numeric" />
          </label>
        </div>
        <button className="secondary-action small manage-lists-button" type="button" onClick={() => setManageExpenseLists((current) => !current)}>
          <SlidersHorizontal size={17} />
          {manageExpenseLists ? "Close type and vendor manager" : "Manage types and vendors"}
        </button>
        {manageExpenseLists && (
          <div className="expense-lookup-manager">
            {expenseTypeEditor}
            <section>
              <div className="charge-heading">
                <strong>Vendors</strong>
                <button
                  className="secondary-action small"
                  type="button"
                  onClick={() => {
                    setVendorEditingId("");
                    setVendorForm(emptyVendorForm);
                  }}
                >
                  <Plus size={16} />
                  Add new
                </button>
              </div>
              <div className="lookup-editor-row">
                <input
                  value={vendorForm.name}
                  onChange={(event) => setVendorForm({ ...vendorForm, name: event.target.value })}
                  placeholder="Vendor name"
                />
                <button className="secondary-action small" type="button" onClick={saveVendor} disabled={!vendorForm.name.trim() || busy === "vendor"}>
                  <Save size={16} />
                  {vendorEditingId ? "Update" : "Add"}
                </button>
              </div>
              <div className="lookup-list">
                {vendors.map((vendor) => (
                  <div key={vendor._id}>
                    <span>{vendor.name}</span>
                    <div className="card-actions">
                      <button className="icon-button" type="button" onClick={() => editVendor(vendor)} title="Edit vendor">
                        <Pencil size={16} />
                      </button>
                      <button className="icon-button danger" type="button" onClick={() => deleteVendor(vendor._id)} title="Delete vendor">
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
        <label>
          Notes
          <textarea value={expenseForm.notes} onChange={(event) => setExpenseForm({ ...expenseForm, notes: event.target.value })} />
        </label>
        <label>
          Invoice link
          <input value={expenseForm.invoiceUrl} onChange={(event) => setExpenseForm({ ...expenseForm, invoiceUrl: event.target.value })} />
        </label>
        {expenseEditingId && expenseForm.invoiceUrl && (
          <div className="inline-actions">
            <button className="secondary-action small" type="button" onClick={() => openInvoice(expenseForm.invoiceUrl)}>
              View current invoice
            </button>
            <button className="secondary-action small danger-text" type="button" onClick={() => setExpenseForm({ ...expenseForm, invoiceUrl: "" })}>
              Remove invoice
            </button>
          </div>
        )}
        <label className="file-pick">
          <Upload size={18} />
          <span>{expenseFile ? expenseFile.name : expenseEditingId ? "Replace invoice PDF/JPG" : "Upload invoice PDF/JPG"}</span>
          <input type="file" accept="image/*,application/pdf" onChange={(event) => setExpenseFile(event.target.files?.[0] || null)} />
        </label>
        {inDialog && expenseDialogError && <p className="message error" role="alert">{expenseDialogError}</p>}
        <button className="primary-action" disabled={busy === "expense"}>
          <Save size={18} />
          {busy === "expense" ? "Saving..." : expenseEditingId ? "Update expense" : "Save expense"}
        </button>
        {expenseEditingId && (
          <button className="secondary-action" type="button" onClick={() => { setExpenseEditingId(""); setExpenseForm(emptyExpenseForm); setExpenseFile(null); }}>
            Clear
          </button>
        )}
      </form>
    );
  }

  const taxOwner = visibleOwners.find((owner) => owner._id === taxOwnerId);
  const taxProperties = taxOwnerId
    ? properties.filter((property) => taxOwner?.properties?.some((name) => sameProperty(name, property.name)))
    : properties;

  const reportSectionActive = ["simpleReports", "income", "saved", "taxHistory"].some((key) => key === tab);
  const settingsSectionActive = ["settings", "owners", "archive", "taxSettings", "toolSettings", "vendorSettings", "expenseTypeSettings"].some((key) => key === tab);
  const navSections: { key: TabKey; label: string; icon: typeof Home; active: boolean; links: [TabKey | "summary", string][] }[] = [
    { key: "reports", label: "Accounting", icon: BarChart3, active: tab === "reports" || tab === "expenses" || tab === "taxes" || tab === "taxTest",
      links: [["reports", "Statement"], ["expenses", "Expenses"], ["summary", "Summary"], ["taxes", "Taxes"], ...(isAdmin ? [["taxTest", "TAX TEST"] as [TabKey, string]] : [])] },
    { key: "simpleReports", label: "Reports", icon: FileText, active: reportSectionActive,
      links: [["simpleReports", "GRI"], ...(isAdmin ? [["income", "Income"] as [TabKey, string]] : []), ["saved", "Saved"], ...(isAdmin ? [["taxHistory", "Tax History"] as [TabKey, string]] : [])] }
  ];
  if (isAdmin) {
    navSections.push(
      { key: "settings", label: "Settings", icon: Settings, active: settingsSectionActive,
        links: [["owners", "Owner Settings"], ["taxSettings", "Tax Settings"], ["archive", "Archive properties"], ["toolSettings", "Tools Settings"], ["settings", "General"]] }
    );
  }
  const includedRecipients = batchRecipients.filter((recipient) => recipient.included);
  const skippedRecipients = [
    ...batchRecipients.filter((recipient) => !recipient.included),
    ...batchSkipped.filter((recipient) => !batchRecipients.some((item) => item.ownerId === recipient.ownerId))
  ];

  return (
    <main className="app-shell">
      <aside className="side-nav">
        <div className="nav-brand">
          <Home size={22} />
          <span>Ocean</span>
        </div>
        <nav className="dashboard-navigation" aria-label="Dashboard">
          {navSections.map(({ key, label, icon: Icon, active, links }) => (
            <div className={`dashboard-nav-group${key === "settings" ? " dashboard-nav-divider" : ""}`} key={key}>
              <button type="button" className={active ? "active" : ""} aria-expanded={openNav.includes(key)} onClick={() => setOpenNav((current) => current.includes(key) ? current.filter((section) => section !== key) : [...current, key])}>
                <Icon size={18} />
                <span>{label}</span>
              </button>
              {openNav.includes(key) && (
                <div className="dashboard-nav-submenu" role="group" aria-label={label}>
                  {links.map(([link, title]) => {
                    const selected = link === "summary"
                      ? tab === "reports" && reportForm.reportKey === "summary"
                      : tab === link && (link !== "reports" || reportForm.reportKey !== "summary");
                    return (
                      <button type="button" key={link} className={selected ? "active" : ""} aria-current={selected ? "page" : undefined}
                        onClick={() => {
                          if (link === "reports" || link === "summary") {
                            setReportForm((current) => ({
                              ...current,
                              reportKey: link === "summary" ? "summary" : "statement",
                              property: "",
                              month: current.month === "full-year" ? String(new Date().getMonth() + 1) : current.month
                            }));
                          }
                          setTab(link === "summary" ? "reports" : link);
                        }}>
                        {title}
                      </button>
                    );
                  })}
                  {key === "settings" && (
                    <>
                      <button type="button" aria-expanded={expenseSettingsOpen}
                        onClick={() => setExpenseSettingsOpen((current) => !current)}>
                        Expenses Settings
                      </button>
                      {expenseSettingsOpen && (
                        <div className="dashboard-nav-submenu" role="group" aria-label="Expenses Settings">
                          <button type="button" className={tab === "vendorSettings" ? "active" : ""}
                            aria-current={tab === "vendorSettings" ? "page" : undefined} onClick={() => setTab("vendorSettings")}>
                            Vendor Settings
                          </button>
                          <button type="button" className={tab === "expenseTypeSettings" ? "active" : ""}
                            aria-current={tab === "expenseTypeSettings" ? "page" : undefined} onClick={() => setTab("expenseTypeSettings")}>
                            Type
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
          {isAdmin && <ToolBoxNav refreshKey={tab} />}
        </nav>
        <button className="logout-button" onClick={logout}>
          <LogOut size={18} />
          <span>Sign out</span>
        </button>
      </aside>

      {tab && <section className={tab === "reports" ? "workspace statement-workspace" : "workspace"}>
        <header className="topbar">
          <div>
            <span>{isAdmin ? "Admin" : "Owner"} workspace</span>
            <h1>
              {tab === "income"
                ? "Income"
                : tab === "taxes"
                  ? "Taxes"
                  : tab === "taxTest" ? "TAX TEST"
                  : tab === "taxHistory" ? "Tax History"
                  : tab === "simpleReports"
                    ? "Reports"
                    : tab === "taxSettings" ? "Tax Settings" : tab === "archive" ? "Archive properties" : tab === "vendorSettings" ? "Vendor Settings"
                      : tab === "expenseTypeSettings" ? "Expense Types" : selectedOwner?.name || user.displayName || "Reports"}
            </h1>
          </div>
          <div className="topbar-actions">
            {isAdmin && ((!reportSectionActive && tab !== "taxes" && tab !== "taxTest") || tab === "saved") && tab !== "archive" && !["taxSettings", "toolSettings", "vendorSettings", "expenseTypeSettings"].includes(tab) && (
              <select value={selectedOwnerId} onChange={(event) => setSelectedOwnerId(event.target.value)}>
                <option value="">All owners</option>
                {visibleOwners.map((owner) => (
                  <option key={owner._id} value={owner._id}>
                    {owner.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </header>

        {(notice || error) && (
          <div className={`message${error ? " error" : ""}${tab === "reports" ? " statement-toast" : ""}`} role={error ? "alert" : "status"}>
            {error || notice}
            <button onClick={() => (error ? setError("") : setNotice(""))} aria-label="Close message">
              <X size={16} />
            </button>
          </div>
        )}

        {tab === "toolSettings" && isAdmin && <ToolBox key="settings" edit />}
        {tab === "taxes" && <TaxesPage key="taxes" />}
        {tab === "taxHistory" && isAdmin && <TaxHistory />}
        {tab === "taxTest" && isAdmin && <TaxesPage key="taxTest" testMode />}

        {tab === "simpleReports" && (
          <SimpleReportsPage
            owners={visibleOwners}
            onEditOwner={(ownerId) => {
              const owner = visibleOwners.find((item) => item._id === ownerId);
              if (owner) editOwner(owner);
            }}
          />
        )}

        {tab === "reports" && (
          <section className="view-band">
            <form className="control-grid" onSubmit={generateReport}>
              <label>
                Report
                <select
                  value={reportForm.reportKey}
                  onChange={(event) => {
                    const reportKey = event.target.value as ReportKey;
                    const supportsFullYear = reportKey === "income" || reportKey === "gri" || reportKey === "1099";
                    const requiresFullYear = reportKey === "1099";
                    setReportForm({
                      ...reportForm,
                      reportKey,
                      month: requiresFullYear
                        ? "full-year"
                        : (!supportsFullYear && reportForm.month === "full-year" ? String(new Date().getMonth() + 1) : reportForm.month),
                      property:
                        reportKey === "income" || reportKey === "gri"
                          ? (reportKey === "gri" && !reportForm.property ? reportPropertyOptions[0] || "" : reportForm.property)
                          : ""
                    });
                  }}
                >
                  {reportOptions
                    .filter((option) => isAdmin || !option.adminOnly)
                    .map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.label}
                      </option>
                    ))}
                </select>
              </label>
              {reportUsesDateRange ? (
                <>
                  <label>
                    From Date
                    <input type="date" value={reportForm.startDate} onChange={(event) => setReportForm({ ...reportForm, startDate: event.target.value })} required />
                  </label>
                  <label>
                    To Date
                    <input type="date" value={reportForm.endDate} onChange={(event) => setReportForm({ ...reportForm, endDate: event.target.value })} required />
                  </label>
                </>
              ) : <label>
                Month
                <select
                  value={reportRequiresFullYear ? "full-year" : reportForm.month}
                  onChange={(event) => {
                    const month = event.target.value;
                    if (reportForm.reportKey === "statement" && (isAdmin ? selectedOwnerId : user.ownerId)) {
                      void runReport({ month });
                    } else {
                      setReportForm((current) => ({ ...current, month }));
                    }
                  }}
                  disabled={reportRequiresFullYear}
                  title={reportRequiresFullYear ? "The 1099 covers the full year." : undefined}
                >
                  {reportSupportsFullYear && <option value="full-year">Full year</option>}
                  {!reportRequiresFullYear && months.map((month, index) => (
                    <option key={month} value={index + 1}>
                      {month}
                    </option>
                  ))}
                </select>
              </label>}
              {!reportUsesDateRange && <label>
                Year
                <select value={reportForm.year} onChange={(event) => setReportForm({ ...reportForm, year: event.target.value })}>
                  {reportYearOptions.map((year) => (
                    <option key={year} value={year}>{year}</option>
                  ))}
                </select>
              </label>}
              {reportSupportsPropertyFilter && (
                <label>
                  Property
                  <select value={reportForm.property} onChange={(event) => setReportForm({ ...reportForm, property: event.target.value })}>
                    {!reportRequiresProperty && <option value="">All properties</option>}
                    {reportPropertyOptions.map((property) => (
                      <option key={property} value={property}>
                        {property}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                className="primary-action"
                disabled={busy === "report" || (!reportIsAdminOnly && !selectedOwnerId) || (reportRequiresProperty && !reportForm.property)}
              >
                <BarChart3 size={18} />
                {busy === "report" ? "Generating..." : "Generate"}
              </button>
              <div className="statement-quick-actions">
                {isAdmin && (
                  <button type="button" className="secondary-action" disabled={!selectedOwnerId} onClick={openExpenseDialog}>
                    <Plus size={16} /> Add expense
                  </button>
                )}
                {currentReport && (
                  <div className="statement-report-actions" inert={busy === "report" || selectionChanged}>
                    {reportForm.reportKey === "statement" && !permanentShareId() && (
                      <button className="secondary-action" type="button" onClick={openMissingReservation}>
                        <Plus size={18} />
                        Add missing reservation
                      </button>
                    )}
                    {!permanentShareId() && (
                      <button type="button" className="secondary-action" onClick={saveReport} disabled={busy === "save-report"}>
                        <Save size={18} />
                        {busy === "save-report" ? "Saving..." : "Save snapshot"}
                      </button>
                    )}
                    <button type="button" className="secondary-action" onClick={downloadPdf} disabled={busy === "pdf" || busy === "save-report"}>
                      <Download size={18} />
                      {busy === "pdf" ? "Downloading..." : "Download PDF"}
                    </button>
                    <button type="button" className="secondary-action" onClick={printPdf} disabled={busy === "print" || busy === "save-report"}>
                      <Printer size={18} />
                      {busy === "print" ? "Opening..." : "Print PDF"}
                    </button>
                    <button className="secondary-action" type="button" onClick={printAllOwners} disabled={!batchMonth} title={batchMonth ? "Print every owner's statement and the summary" : "Choose a month first."}>
                      <Printer size={18} />
                      Print all
                    </button>
                    <button className="secondary-action" type="button" onClick={() => void openBatchEmail()} disabled={!batchMonth || busy === "batch-email"} title={batchMonth ? "Preview recipients, then lock each statement" : "Choose a month first."}>
                      <Mail size={18} />
                      {busy === "batch-email" && batchStep === "loading" ? "Loading owners..." : "Email all owners"}
                    </button>
                    <button type="button" className="secondary-action" onClick={openEmailClient} disabled={busy === "email" || busy === "save-report"}>
                      <Mail size={18} />
                      {emailButtonLabel()}
                    </button>
                    {reportForm.reportKey === "1099" && (
                      <>
                        <p className="helper-line batch-month-note">Amounts come from locked statements. A month with no locked statement is flagged instead of shown as zero.</p>
                        <button className="secondary-action" type="button" onClick={() => void download1099("pdf")} disabled={busy.startsWith("1099")}>
                          <Download size={18} />
                          {busy === "1099-pdf" ? "Downloading..." : "1099 PDF"}
                        </button>
                        <button className="secondary-action" type="button" onClick={() => void download1099("xlsx")} disabled={busy.startsWith("1099")}>
                          <Download size={18} />
                          {busy === "1099-xlsx" ? "Downloading..." : "1099 Excel"}
                        </button>
                        {isAdmin && (
                          <button className="secondary-action" type="button" onClick={() => void showAllOwners1099()} disabled={busy === "1099-all"}>
                            <FileText size={18} />
                            {busy === "1099-all" ? "Loading..." : "All owners"}
                          </button>
                        )}
                      </>
                    )}
                    {reportForm.reportKey === "allOwnersTax" && isAdmin && (
                      <button className="secondary-action" type="button" onClick={() => openTaxSettings()}>
                        <MapPinned size={18} />
                        Tax settings
                      </button>
                    )}
                  </div>
                )}
              </div>
            </form>

            {currentReport && (
              <section className="report-stage" inert={busy === "report" || selectionChanged}>
                {statementLock?.locked && (
                  <div className="message statement-lock">
                    <div className="status-pill final">
                      <Lock size={16} aria-hidden="true" />
                      <span>Final. Emailed to {ownerShortName(selectedOwner?.name)} on {formatDay(statementLock.lockedAt)}.</span>
                    </div>
                    <a href={`/share/${statementLock.shareId}`} target="_blank" rel="noreferrer">Open the permanent link</a>
                    {isAdmin && (
                      <>
                        <button className="secondary-action" type="button" onClick={openModify}>
                          <Pencil size={16} />
                          Modify
                        </button>
                        <button className="secondary-action" type="button" onClick={() => { setUnlockOpen(true); setModifyOpen(false); setEmailConfirm(false); }}>
                          <Unlock size={16} />
                          Unlock statement
                        </button>
                      </>
                    )}
                  </div>
                )}
                {unlockOpen && statementMatches() && statementLock?.locked && (
                  <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Unlock statement">
                    <form className="editor-panel statement-action-dialog" onSubmit={(event) => void unlockStatement(event)}>
                      <h2>Unlock this statement?</h2>
                      <div className="message error" role="alert">
                        <span>This statement was already sent to the owner. The sent link stays as it is. Unlocking lets you edit and recalculate, then approve a new snapshot. The earlier totals stay in the audit.</span>
                      </div>
                      <div className="inline-actions">
                        <button className="secondary-action" type="button" onClick={() => setUnlockOpen(false)}>Cancel</button>
                        <button className="primary-action" type="submit" disabled={busy === "unlock"}>
                          {busy === "unlock" ? "Unlocking..." : "Unlock statement"}
                        </button>
                      </div>
                    </form>
                  </div>
                )}
                {emailConfirm && statementMatches() && statementLock && !statementLock.locked && (
                  <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Email and lock statement">
                    <form className="editor-panel statement-action-dialog email-confirm" onSubmit={(event) => { event.preventDefault(); void sendOwnerEmail(); }}>
                      <h2>Email {ownerShortName(selectedOwner?.name)} and lock {months[Number(reportForm.month) - 1]}?</h2>
                      <p>You can still modify later; each change is recorded.</p>
                      <div className="inline-actions">
                        <button className="secondary-action" type="button" onClick={() => setEmailConfirm(false)}>Cancel</button>
                        <button className="primary-action" type="submit" disabled={busy === "email"}>
                          {busy === "email" ? "Saving..." : `Email ${ownerShortName(selectedOwner?.name)} and lock`}
                        </button>
                      </div>
                    </form>
                  </div>
                )}
                {statementLock && !statementLock.locked && statementLock.previouslySent && isAdmin && (
                    <div className="message statement-lock">
                      <div className="status-pill draft">Unlocked. Edit this month, then approve it to lock a new snapshot.</div>
                      {statementLock.sentShareId && <a href={`/share/${statementLock.sentShareId}`} target="_blank" rel="noreferrer">Sent version</a>}
                    </div>
                )}
                {modifyOpen && statementLock?.locked && (
                  <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Modify statement">
                    <form className="editor-panel statement-action-dialog statement-modify" onSubmit={saveModification}>
                      <div className="panel-heading">
                        <Pencil size={18} />
                        <h2>Modify this final statement</h2>
                      </div>
                      <p className="muted-copy">Saving does not email the owner again. The same link updates, and the change is recorded.</p>
                      {modifyLines.length === 0 && <p className="muted-copy">No lines yet. Add a charge, or save to clear this month&apos;s fees.</p>}
                      {modifyLines.map((line, index) => (
                        <div className="modify-line" key={index}>
                          <label>
                            Description
                            <input
                              value={line.label}
                              onChange={(event) =>
                                setModifyLines((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, label: event.target.value } : item)))
                              }
                            />
                          </label>
                          <label>
                            Amount
                            <span className={fieldErrors[index] ? "amount-field invalid" : "amount-field"}>
                              <span aria-hidden="true">$</span>
                              <input
                                ref={(node) => { amountRefs.current[index] = node; }}
                                value={line.amount}
                                inputMode="decimal"
                                aria-invalid={fieldErrors[index] ? "true" : "false"}
                                aria-describedby={fieldErrors[index] ? `modify-amount-error-${index}` : undefined}
                                onChange={(event) => {
                                  setFieldErrors((current) => {
                                    if (!current[index]) return current;
                                    const next = { ...current };
                                    delete next[index];
                                    return next;
                                  });
                                  setModifyLines((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, amount: event.target.value } : item)));
                                }}
                              />
                            </span>
                            {fieldErrors[index] && <span className="field-error" id={`modify-amount-error-${index}`}>{fieldErrors[index]}</span>}
                          </label>
                          <button
                            className="secondary-action"
                            type="button"
                            onClick={() => setModifyLines((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                      <div className="inline-actions">
                        <button className="secondary-action" type="button" onClick={() => { setModifyOpen(false); setFieldErrors({}); }}>
                          Cancel
                        </button>
                        <button className="secondary-action" type="button" onClick={() => setModifyLines((current) => [...current, { label: "", amount: "" }])}>
                          <Plus size={16} />
                          Add line
                        </button>
                        <button className="primary-action" type="submit" disabled={busy === "modify"}>
                          {busy === "modify" ? "Saving..." : "Save and lock again"}
                        </button>
                      </div>
                    </form>
                  </div>
                )}
                <div className="statement-row-status" role="status">{statementRowStatus}</div>
                <div className="statement-preview-frame">
                  {statementLock && !statementLock.locked && !statementLock.previouslySent && isAdmin && (
                    <div className="status-pill draft statement-draft-badge">Draft, not sent</div>
                  )}
                  <div ref={reportPreviewRef} className="report-preview" dangerouslySetInnerHTML={statementHtml} />
                </div>
              </section>
            )}
          </section>
        )}

        {tab === "income" && isAdmin && <AdminIncome />}

        {tab === "archive" && isAdmin && (
          <section className="editor-panel property-archive">
            {archivedOwners.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Owner</th><th>Properties</th><th>Action</th></tr></thead>
                  <tbody>
                    {archivedOwners.map((owner) => (
                      <tr key={owner._id}>
                        <td>{owner.name}</td>
                        <td>{owner.properties?.length ? owner.properties.join(", ") : "No properties assigned"}</td>
                        <td>
                          <button type="button" className="secondary-action small" disabled={busy === "archive-owner"} onClick={() => void setOwnerArchived(owner, false)}>
                            Restore
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p>No archived owner properties.</p>}
          </section>
        )}

        {tab === "owners" && isAdmin && (
          <section className="split-view single-view">
            <form className="editor-panel" onSubmit={saveOwner}>
              <div className="panel-heading">
                <SlidersHorizontal size={20} />
                <h2>{creatingOwner ? "New Owner" : `${selectedOwner?.name || "Owner"} Settings`}</h2>
                {!creatingOwner && (
                  <button className="secondary-action small panel-heading-action" type="button" onClick={createOwner}>
                    <Plus size={16} />
                    New owner
                  </button>
                )}
              </div>
              <div className="form-grid">
                <label>
                  Name
                  <input value={ownerForm.name} onChange={(event) => setOwnerForm({ ...ownerForm, name: event.target.value })} required />
                </label>
                <label>
                  Email
                  <input value={ownerForm.email} onChange={(event) => setOwnerForm({ ...ownerForm, email: event.target.value })} type="email" />
                </label>
                <label>
                  Type
                  <select value={ownerForm.type} onChange={(event) => setOwnerForm({ ...ownerForm, type: event.target.value })}>
                    <option value="draft">Draft</option>
                    <option value="payout">Payout</option>
                    <option value="split">Split</option>
                  </select>
                </label>
                <label>
                  PMC percent
                  <input value={ownerForm.percent} onChange={(event) => setOwnerForm({ ...ownerForm, percent: event.target.value })} inputMode="decimal" />
                  <span className="muted-copy">Enter 12 or 0.12 for 12%. A rate above 100% is rejected.</span>
                </label>
                <label>
                  Sales fee percent
                  <input value={ownerForm.salesFeePercent} onChange={(event) => setOwnerForm({ ...ownerForm, salesFeePercent: event.target.value })} inputMode="decimal" />
                </label>
                <label>
                  Split owner percent
                  <input value={ownerForm.splitOwnerPercent} onChange={(event) => setOwnerForm({ ...ownerForm, splitOwnerPercent: event.target.value })} inputMode="decimal" />
                </label>
                <label>
                  Owner stay cleaning fee
                  <input value={ownerForm.cleaningFee} onChange={(event) => setOwnerForm({ ...ownerForm, cleaningFee: event.target.value })} inputMode="decimal" />
                </label>
              </div>
              <label>
                Guesty report URL
                <input value={ownerForm.guestyReportUrl} onChange={(event) => setOwnerForm({ ...ownerForm, guestyReportUrl: event.target.value })} />
              </label>
              <label>
                Guesty all-properties URL
                <input value={ownerForm.guestyAllPropertiesUrl} onChange={(event) => setOwnerForm({ ...ownerForm, guestyAllPropertiesUrl: event.target.value })} />
              </label>
              <label>
                Properties
                <textarea value={ownerForm.properties} onChange={(event) => setOwnerForm({ ...ownerForm, properties: event.target.value })} />
              </label>
              <label>
                Portal password
                <input
                  value={ownerForm.portalPassword}
                  onChange={(event) => setOwnerForm({ ...ownerForm, portalPassword: event.target.value })}
                  type="password"
                  placeholder={ownerEditingId ? "Leave blank to keep current" : "Optional owner login"}
                />
              </label>
              <div className="fee-editor">
                <div className="panel-heading small">
                  <CircleDollarSign size={18} />
                  <h3>Fees and recurring charges</h3>
                </div>

                <div className="charge-section">
                  <div className="charge-heading">
                    <strong>Base recurring charges</strong>
                    <button className="secondary-action small" type="button" onClick={() => addArrayRow("recurringCharges", { label: "", amount: 0 })}>
                      <Plus size={16} />
                      Add
                    </button>
                  </div>
                  {parseFormArray<{ label?: string; amount?: number | string }>(ownerForm.recurringCharges).map((charge, index) => (
                    <div className="charge-row two" key={`recurring-${index}`}>
                      <input value={charge.label || ""} onChange={(event) => updateArrayField("recurringCharges", index, "label", event.target.value)} placeholder="Label" />
                      <input value={String(charge.amount ?? "")} onChange={(event) => updateArrayField("recurringCharges", index, "amount", event.target.value)} inputMode="decimal" placeholder="Amount" />
                      <button className="icon-button danger" type="button" onClick={() => removeArrayRow("recurringCharges", index)} title="Remove charge">
                        <Trash2 size={17} />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="charge-section">
                  <div className="charge-heading">
                    <strong>Monthly recurring</strong>
                    <button className="secondary-action small" type="button" onClick={() => addArrayRow("monthlyRecurringCharges", { month: 1, label: "", amount: 0 })}>
                      <Plus size={16} />
                      Add
                    </button>
                  </div>
                  {parseFormArray<{ month?: number | string; label?: string; amount?: number | string }>(ownerForm.monthlyRecurringCharges).map((charge, index) => (
                    <div className="charge-row two" key={`monthly-${index}`}>
                      <input value={charge.label || ""} onChange={(event) => updateArrayField("monthlyRecurringCharges", index, "label", event.target.value)} placeholder="Label" />
                      <input value={String(charge.amount ?? "")} onChange={(event) => updateArrayField("monthlyRecurringCharges", index, "amount", event.target.value)} inputMode="decimal" placeholder="Amount" />
                      <button className="icon-button danger" type="button" onClick={() => removeArrayRow("monthlyRecurringCharges", index)} title="Remove charge">
                        <Trash2 size={17} />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="charge-section">
                  <div className="charge-heading">
                    <strong>Specific date recurring</strong>
                    <button className="secondary-action small" type="button" onClick={() => addArrayRow("specificDateRecurringCharges", { month: 1, day: 1, label: "", amount: 0 })}>
                      <Plus size={16} />
                      Add
                    </button>
                  </div>
                  {parseFormArray<{ month?: number | string; day?: number | string; label?: string; amount?: number | string }>(ownerForm.specificDateRecurringCharges).map((charge, index) => (
                    <div className="charge-row four" key={`specific-${index}`}>
                      <input value={String(charge.month ?? "")} onChange={(event) => updateArrayField("specificDateRecurringCharges", index, "month", event.target.value)} inputMode="numeric" placeholder="Month" />
                      <input value={String(charge.day ?? "")} onChange={(event) => updateArrayField("specificDateRecurringCharges", index, "day", event.target.value)} inputMode="numeric" placeholder="Day" />
                      <input value={charge.label || ""} onChange={(event) => updateArrayField("specificDateRecurringCharges", index, "label", event.target.value)} placeholder="Label" />
                      <input value={String(charge.amount ?? "")} onChange={(event) => updateArrayField("specificDateRecurringCharges", index, "amount", event.target.value)} inputMode="decimal" placeholder="Amount" />
                      <button className="icon-button danger" type="button" onClick={() => removeArrayRow("specificDateRecurringCharges", index)} title="Remove charge">
                        <Trash2 size={17} />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="charge-section">
                  <div className="charge-heading">
                    <strong>Date range recurring</strong>
                    <button className="secondary-action small" type="button" onClick={() => addArrayRow("dateRangeRecurringCharges", { startDate: "", endDate: "", label: "", amount: 0, schedule: "monthly" })}>
                      <Plus size={16} />
                      Add
                    </button>
                  </div>
                  {parseFormArray<{ startDate?: string; endDate?: string; label?: string; amount?: number | string; schedule?: "monthly" | "annual" }>(ownerForm.dateRangeRecurringCharges).map((charge, index) => (
                    <div className="charge-row" key={`range-${index}`}>
                      <details>
                        <summary>{charge.startDate && charge.endDate ? `${charge.startDate} to ${charge.endDate}` : "Choose dates"}</summary>
                        <fieldset>
                          <legend>Charge date range</legend>
                          <label>Start date
                            <input type="date" required value={charge.startDate || ""} onChange={(event) => updateArrayField("dateRangeRecurringCharges", index, "startDate", event.target.value)} />
                          </label>
                          <label>End date
                            <input type="date" required min={charge.startDate || undefined} value={charge.endDate || ""} onChange={(event) => updateArrayField("dateRangeRecurringCharges", index, "endDate", event.target.value)} />
                          </label>
                          <label>Frequency
                            <select value={charge.schedule || ""} onChange={(event) => updateArrayField("dateRangeRecurringCharges", index, "schedule", event.target.value)}>
                              <option value="">Once per statement in range</option>
                              <option value="monthly">Monthly during these dates</option>
                              <option value="annual">Monthly, repeat every year</option>
                            </select>
                          </label>
                        </fieldset>
                      </details>
                      <input value={charge.label || ""} onChange={(event) => updateArrayField("dateRangeRecurringCharges", index, "label", event.target.value)} placeholder="Label" />
                      <input value={String(charge.amount ?? "")} onChange={(event) => updateArrayField("dateRangeRecurringCharges", index, "amount", event.target.value)} inputMode="decimal" placeholder="Amount" />
                      <button className="icon-button danger" type="button" onClick={() => removeArrayRow("dateRangeRecurringCharges", index)} title="Remove charge">
                        <Trash2 size={17} />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="charge-section">
                  <div className="charge-heading">
                    <strong>Cleaning caps</strong>
                    <button className="secondary-action small" type="button" onClick={() => addArrayRow("cleaningCaps", { property: "", maxAmount: 0 })}>
                      <Plus size={16} />
                      Add
                    </button>
                  </div>
                  {parseFormArray<{ property?: string; maxAmount?: number | string }>(ownerForm.cleaningCaps).map((cap, index) => (
                    <div className="charge-row two" key={`cap-${index}`}>
                      <input value={cap.property || ""} onChange={(event) => updateArrayField("cleaningCaps", index, "property", event.target.value)} placeholder="Property" />
                      <input value={String(cap.maxAmount ?? "")} onChange={(event) => updateArrayField("cleaningCaps", index, "maxAmount", event.target.value)} inputMode="decimal" placeholder="Max amount" />
                      <button className="icon-button danger" type="button" onClick={() => removeArrayRow("cleaningCaps", index)} title="Remove cap">
                        <Trash2 size={17} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
              <div className="button-row">
                <button className="primary-action" disabled={busy === "owner"}>
                  <Save size={18} />
                  {creatingOwner ? "Create owner" : "Save owner"}
                </button>
                {ownerSaveStatus?.id === ownerEditingId && (
                  <p role={ownerSaveStatus.error ? "alert" : "status"}>{ownerSaveStatus.text}</p>
                )}
                {!creatingOwner && selectedOwner && ownerEditingId === selectedOwner._id && (
                  <button type="button" className="secondary-action" disabled={Boolean(busy)} onClick={() => {
                    if (window.confirm(`Archive ${selectedOwner.name} and remove them from the owner dropdowns?`)) {
                      void setOwnerArchived(selectedOwner, true);
                    }
                  }}>
                    <FileArchive size={18} />
                    Archive owner
                  </button>
                )}
                {creatingOwner && (
                  <button className="secondary-action" type="button" onClick={cancelCreateOwner}>
                    <X size={18} />
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </section>
        )}

        {tab === "expenses" && (
          <section className="split-view">
            {isAdmin && (
              renderExpenseForm()
            )}

            {!expenseEditingId && (
              <div className="list-panel wide">
                <div className="expense-period-heading">
                  <div>
                    <span>Showing</span>
                    <h2>
                      {expenseForm.property === "OWNER" ? "Owner-level" : expenseForm.property} · {months[Number(expenseForm.month) - 1]} {expenseForm.year}
                    </h2>
                  </div>
                  <strong>{ownerExpenses.length} expense{ownerExpenses.length === 1 ? "" : "s"}</strong>
                </div>
                {ownerExpenses.map((expense) => (
                  <article className="expense-row" key={expense._id}>
                    <div>
                      <span>{expense.property}</span>
                      <h3>{expense.type}</h3>
                      <p>
                        {expense.vendor || "No vendor"} · {expense.month}/{expense.year}
                      </p>
                    </div>
                    <strong>{money(expense.amount)}</strong>
                    <div className="card-actions">
                      {expense.invoiceUrl && (
                        <button className="secondary-action small" onClick={() => openInvoice(expense.invoiceUrl)}>
                          Invoice
                        </button>
                      )}
                      {isAdmin && (
                        <button className="icon-button" onClick={() => editExpense(expense)} title="Edit expense">
                          <Eye size={17} />
                        </button>
                      )}
                      {isAdmin && (
                        <button className="icon-button danger" onClick={() => deleteExpense(expense._id)} title="Delete expense">
                          <Trash2 size={17} />
                        </button>
                      )}
                    </div>
                  </article>
                ))}
                {ownerExpenses.length === 0 && (
                  <p className="empty-state">
                    No expenses for {months[Number(expenseForm.month) - 1]} {expenseForm.year}.
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {tab === "saved" && (
          <section className="view-band">
            <div className="saved-grid">
              {ownerSavedReports.map((report) => (
                <article className="saved-card" key={report._id}>
                  <span>{report.periodLabel}</span>
                  <h3>{report.reportTitle}</h3>
                  <p>{new Date(report.createdAt).toLocaleString()}</p>
                  <div className="card-actions">
                    <a className="secondary-action" href={`/share/${report.shareId}`} target="_blank">
                      <Eye size={17} />
                      Open share link
                    </a>
                    <button
                      className="icon-button danger"
                      type="button"
                      onClick={() => deleteSavedReport(report.shareId)}
                      title="Delete saved report"
                      disabled={busy === "saved-delete"}
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                </article>
              ))}
              {ownerSavedReports.length === 0 && (
                <p className="empty-state">Saved reports for {selectedOwner?.name || "this owner"} will appear here.</p>
              )}
            </div>
          </section>
        )}

        {tab === "expenseTypeSettings" && isAdmin && (
          <section className="editor-panel compact">{expenseTypeEditor}</section>
        )}

        {(tab === "settings" || tab === "taxSettings" || tab === "vendorSettings") && isAdmin && (
          <section className="split-view single-view">
            {tab === "settings" && <form className="editor-panel compact" onSubmit={saveSettings}>
              <div className="panel-heading">
                <Settings size={20} />
                <h2>App Settings</h2>
              </div>
              <label>
                Guesty cache TTL minutes
                <input
                  value={settingsForm.guestyCacheTtlMinutes}
                  onChange={(event) => setSettingsForm({ ...settingsForm, guestyCacheTtlMinutes: event.target.value })}
                  inputMode="numeric"
                />
              </label>
              <label>
                Default cleaning caps
                <textarea value={settingsForm.defaultCleaningCaps} onChange={(event) => setSettingsForm({ ...settingsForm, defaultCleaningCaps: event.target.value })} />
              </label>
              <label>
                1099 amount
                <select value={settingsForm.tenNinetyNineBasis} onChange={(event) => setSettingsForm({ ...settingsForm, tenNinetyNineBasis: event.target.value })}>
                  <option value="ownerPayout">Owner payout on the locked statement</option>
                  <option value="grossRents">Gross rents (net accommodation on the locked statement)</option>
                </select>
              </label>
              <button className="primary-action" disabled={busy === "settings"}>
                <Save size={18} />
                Save settings
              </button>
            </form>}

            <div className="settings-stack">
              {tab === "taxSettings" && <>
              <JurisdictionSettings />
              <form className="editor-panel compact" onSubmit={saveProperty} ref={propertySettingsRef}>
                <div className="panel-heading">
                  <Building2 size={20} />
                  <h2>{propertyEditingId ? "Edit Property" : "Properties"}</h2>
                </div>
                <label>
                  Owner
                  <select value={taxOwnerId} onChange={(event) => {
                    setTaxOwnerId(event.target.value);
                    setPropertyEditingId("");
                    setPropertyForm(emptyPropertyForm);
                  }}>
                    <option value="">All owners</option>
                    {visibleOwners.map((owner) => <option key={owner._id} value={owner._id}>{owner.name}</option>)}
                  </select>
                </label>
                <label>
                  Select property
                  <select
                    value={propertyForm.name}
                    onChange={(event) => {
                      const propertyName = event.target.value;
                      if (!propertyName) {
                        setPropertyEditingId("");
                        setPropertyForm({ ...emptyPropertyForm, taxFlags: new Set() });
                        return;
                      }
                      loadPropertySettings(propertyName);
                    }}
                  >
                    <option value="">New property</option>
                    {taxProperties.map((property) => (
                      <option key={property._id} value={property.name}>
                        {property.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Property name
                  <input value={propertyForm.name} onChange={(event) => setPropertyForm({ ...propertyForm, name: event.target.value })} required />
                </label>
                <label>
                  Report address
                  <input value={propertyForm.reportAddress} onChange={(event) => setPropertyForm({ ...propertyForm, reportAddress: event.target.value })} placeholder="100 Sample Street, Sample City, SC 29500" />
                </label>
                <label>
                  Street
                  <input value={propertyForm.street} onChange={(event) => setPropertyForm({ ...propertyForm, street: event.target.value })} />
                </label>
                <label>
                  City
                  <input value={propertyForm.city} onChange={(event) => setPropertyForm({ ...propertyForm, city: event.target.value })} />
                </label>
                <label>
                  State
                  <input value={propertyForm.state} onChange={(event) => setPropertyForm({ ...propertyForm, state: event.target.value })} />
                </label>
                <label>
                  ZIP
                  <input value={propertyForm.postalCode} onChange={(event) => setPropertyForm({ ...propertyForm, postalCode: event.target.value })} />
                </label>
                <label>
                  Managed from
                  <input type="date" value={propertyForm.managedFrom} onChange={(event) => setPropertyForm({ ...propertyForm, managedFrom: event.target.value })} />
                </label>
                <label>
                  Managed through
                  <input type="date" value={propertyForm.managedTo} onChange={(event) => setPropertyForm({ ...propertyForm, managedTo: event.target.value })} />
                </label>
                <details><summary>Filing account override</summary>
                <JurisdictionSelect value={propertyForm.jurisdictionId} onChange={(jurisdictionId) => setPropertyForm({ ...propertyForm, jurisdictionId })} />
                <label>
                  Municipality
                  <input
                    value={propertyForm.municipality}
                    onChange={(event) => setPropertyForm({ ...propertyForm, municipality: event.target.value })}
                    placeholder="Myrtle Beach, Horry County, North Myrtle Beach"
                  />
                </label>
                </details>
                <div className="flag-row">
                  {Object.entries({ SC: "South Carolina", MB: "Myrtle Beach", NMB: "North Myrtle Beach", SSB: "Surfside Beach", HC: "Horry County", GTC: "Georgetown County" }).map(([flag, label]) => (
                    <label key={flag}>
                      <input
                        type="checkbox"
                        checked={propertyForm.taxFlags.has(flag)}
                        onChange={(event) => {
                          const next = new Set(propertyForm.taxFlags);
                          if (event.target.checked) next.add(flag);
                          else next.delete(flag);
                          setPropertyForm({ ...propertyForm, taxFlags: next });
                        }}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={propertyForm.excludeFromTaxReport}
                    onChange={(event) => setPropertyForm({ ...propertyForm, excludeFromTaxReport: event.target.checked })}
                  />
                  Exclude from tax report
                </label>
                <button className="secondary-action">
                  <Save size={17} />
                  {propertyEditingId ? "Update tax settings" : "Save tax settings"}
                </button>
                {propertyEditingId && (
                  <div className="card-actions">
                    <button className="secondary-action" type="button" onClick={() => { setPropertyEditingId(""); setPropertyForm(emptyPropertyForm); }}>
                      Clear
                    </button>
                    <button className="icon-button danger" type="button" onClick={() => deleteProperty(propertyEditingId)} title="Delete property">
                      <Trash2 size={17} />
                    </button>
                  </div>
                )}
                <div className="chip-list">
                  {taxProperties.map((property) => (
                    <button className="chip-button" type="button" key={property._id} onClick={() => loadPropertySettings(property.name)}>
                      {property.name}
                    </button>
                  ))}
                </div>
              </form>
              </>}

              {tab === "vendorSettings" && <form className="editor-panel compact" onSubmit={saveVendor}>
                <div className="panel-heading">
                  <CircleDollarSign size={20} />
                  <h2>{vendorEditingId ? "Edit Vendor" : "Vendors"}</h2>
                </div>
                <label>
                  Vendor name
                  <input value={vendorForm.name} onChange={(event) => setVendorForm({ ...vendorForm, name: event.target.value })} required />
                </label>
                <label>
                  Phone
                  <input value={vendorForm.phone} onChange={(event) => setVendorForm({ ...vendorForm, phone: event.target.value })} />
                </label>
                <button className="secondary-action">
                  <Save size={17} />
                  {vendorEditingId ? "Update vendor" : "Save vendor"}
                </button>
                {vendorEditingId && (
                  <div className="card-actions">
                    <button className="secondary-action" type="button" onClick={() => { setVendorEditingId(""); setVendorForm(emptyVendorForm); }}>
                      Clear
                    </button>
                    <button className="icon-button danger" type="button" onClick={() => deleteVendor(vendorEditingId)} title="Delete vendor">
                      <Trash2 size={17} />
                    </button>
                  </div>
                )}
                <div className="chip-list">
                  {vendors.map((vendor) => (
                    <button className="chip-button" type="button" key={vendor._id} onClick={() => editVendor(vendor)}>
                      {vendor.name}
                    </button>
                  ))}
                </div>
              </form>}
            </div>
          </section>
        )}
      </section>}

      {expenseDialogOpen && (
        <dialog
          ref={expenseDialogRef}
          className="statement-expense-dialog"
          aria-labelledby="statement-expense-title"
          onCancel={(event) => {
            event.preventDefault();
            if (busy !== "expense") closeExpenseDialog();
          }}
        >
          {renderExpenseForm(true)}
        </dialog>
      )}

      {statementEdit && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <form className="statement-edit-modal" onSubmit={saveStatementEdit}>
            <button className="modal-close" type="button" onClick={() => setStatementEdit(null)} aria-label="Close editor">
              <X size={22} />
            </button>
            <h2>{statementEdit.isNew ? "Add missing reservation" : "Edit statement row"}</h2>
            <div className="modal-field-grid">
              {statementEdit.fields.map((field) => (
                <label key={field.key}>
                  {field.label}
                  {field.key === "property" && selectedOwner?.properties?.length ? (
                    <select
                      value={statementEdit.values[field.key] || ""}
                      required={Boolean(statementEdit.isNew)}
                      onChange={(event) => {
                        setStatementEdit({
                          ...statementEdit,
                          values: { ...statementEdit.values, [field.key]: event.target.value }
                        });
                      }}
                    >
                      {selectedOwner.properties.map((property) => (
                        <option key={property} value={property}>{property}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={field.type === "date" ? "date" : "text"}
                      value={statementEdit.values[field.key] || ""}
                      inputMode={field.type === "number" ? "decimal" : undefined}
                      required={Boolean(
                        statementEdit.isNew &&
                        ["property", "reservationCode", "guestName", "checkIn", "checkOut", "netAcc"].includes(field.key)
                      )}
                      onChange={(event) => {
                      const value = event.target.value;
                      const values = { ...statementEdit.values, [field.key]: value };
                      setStatementEdit({
                        ...statementEdit,
                        values: field.key === "netAcc" ? calculatedReservationValues(moneyToNumber(value), values) : values
                      });
                      }}
                    />
                  )}
                </label>
              ))}
            </div>
            <div className="button-row">
              <button type="button" className="secondary-action" onClick={() => setStatementEdit(null)}>
                Cancel
              </button>
              <button className="primary-action">{statementEdit.isNew ? "Add reservation" : "Save"}</button>
            </div>
          </form>
        </div>
      )}

      {batchOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="batch-email-title">
          <form
            className="email-modal batch-email-dialog"
            onSubmit={(event) => {
              event.preventDefault();
              if (batchStep === "preview") setBatchStep("confirm");
              if (batchStep === "confirm") void confirmBatchEmail();
            }}
          >
            <button className="modal-close" type="button" onClick={() => setBatchOpen(false)} aria-label="Close email all">
              <X size={22} />
            </button>
            <div>
              <span>All owners</span>
              <h2 id="batch-email-title">
                {batchStep === "loading" && "Loading owners"}
                {batchStep === "error" && "Owners could not be loaded"}
                {batchStep === "preview" && (batchRecipients.length ? batchConfirmCopy(batchMonthLabel, batchRecipients).title : "No owners to email")}
                {batchStep === "confirm" && batchConfirmCopy(batchMonthLabel, batchRecipients).confirmTitle}
                {batchStep === "result" && batchResultTitle(batchMonthLabel, batchResult.filter((item) => !item.error).length, skippedRecipients.length)}
              </h2>
            </div>
            {batchStep === "loading" && <p>Loading owners...</p>}
            {batchStep === "error" && <p className="field-error">{batchError}</p>}
            {batchStep === "preview" && <p>{batchRecipients.length ? batchConfirmCopy(batchMonthLabel, batchRecipients).detail : "There are no owners to include."}</p>}
            {batchStep === "confirm" && <p>{batchConfirmCopy(batchMonthLabel, batchRecipients).confirmDetail}</p>}
            {batchStep === "result" && <p>Nothing has been sent. Open a Gmail draft, then press Send in Gmail.</p>}
            {batchStep !== "loading" && batchStep !== "error" && (
              <>
                <ul className="batch-recipient-list">
                  {includedRecipients.map((recipient) => {
                    const result = batchResult.find((item) => item.email === recipient.email && item.name === recipient.name);
                    return (
                      <li key={recipient.ownerId}>
                        <strong>{recipient.name}</strong>
                        <span className="batch-email-address">{recipient.email}</span>
                        {result?.error && <span className="field-error">{result.error}</span>}
                        {result?.gmailUrl && <a href={result.gmailUrl} target="_blank" rel="noreferrer">Open Gmail draft</a>}
                      </li>
                    );
                  })}
                </ul>
                {skippedRecipients.length > 0 && (
                  <div className="batch-skipped-group">
                    <h3>Skipped, no email address ({skippedRecipients.length})</h3>
                    <ul className="batch-recipient-list">
                      {skippedRecipients.map((recipient) => (
                        <li key={recipient.ownerId}>
                          <strong>{recipient.name}</strong>
                          <span className="batch-skip-reason">{recipient.reason || "No email address"}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
            <div className="inline-actions">
              <button className="secondary-action" type="button" onClick={() => setBatchOpen(false)}>{batchStep === "result" ? "Close" : "Cancel"}</button>
              {batchStep === "error" && (
                <button className="primary-action" type="button" onClick={() => void openBatchEmail()}>Try again</button>
              )}
              {batchStep === "preview" && (
                <button className="primary-action" type="submit" disabled={!batchRecipients.some((recipient) => recipient.included)}>
                  {`Email ${includedRecipients.length} ${includedRecipients.length === 1 ? "owner" : "owners"}`}
                </button>
              )}
              {batchStep === "confirm" && (
                <button className="primary-action" type="submit" disabled={busy === "batch-email"}>
                  {busy === "batch-email" ? "Locking..." : batchConfirmCopy(batchMonthLabel, batchRecipients).confirmButton}
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {emailDraft && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <form className="email-modal" onSubmit={(event) => { event.preventDefault(); sendEmailDraft(); }}>
            <button className="modal-close" type="button" onClick={() => setEmailDraft(null)} aria-label="Close email">
              <X size={22} />
            </button>
            <div>
              <span>Email owner</span>
              <h2>Send statement</h2>
            </div>
            <label>
              Email to
              <input value={emailDraft.to} onChange={(event) => setEmailDraft({ ...emailDraft, to: event.target.value })} type="email" />
            </label>
            <label>
              Subject
              <input value={emailDraft.subject} onChange={(event) => setEmailDraft({ ...emailDraft, subject: event.target.value })} />
            </label>
            <label>
              Message
              <textarea value={emailDraft.message} onChange={(event) => setEmailDraft({ ...emailDraft, message: event.target.value })} />
            </label>
            <label>
              Report link
              <input value={emailDraft.reportLink} onChange={(event) => setEmailDraft({ ...emailDraft, reportLink: event.target.value })} />
            </label>
            <div className="button-row">
              <button type="button" className="secondary-action" onClick={() => setEmailDraft(null)}>
                Close
              </button>
              <button className="primary-action">
                <Send size={18} />
                Open Gmail
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
