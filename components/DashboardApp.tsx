"use client";

import { AchConfirmation } from "./AchConfirmation";
import { propertyTaxLocation } from "@/lib/property-tax-settings";
import { scLocationCodes } from "@/lib/tax-forms/sc-location-codes";

import { styleReportTables } from "@/lib/reporting/sanitize";
import { ManageStaffUsers } from "@/components/ManageStaffUsers";
import { PortalNotifications } from "@/components/PortalNotifications";
import { accountantEmail, greetOwner, testEmail } from "@/lib/report-email";
import { AdminReminders } from "@/components/AdminReminders";
import Link from "next/link";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Link2,
  ArrowRight,
  BarChart3,
  Building2,
  CircleDollarSign,
  CalendarPlus,
  Eye,
  FileArchive,
  Home,
  Lock,
  Unlock,
  LogOut,
  Menu,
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
import { Closeouts } from "@/components/Closeouts";
import { LegacyReportArchive } from "@/components/LegacyReportArchive";
import { AnnualDocuments } from "@/components/AnnualDocuments";
import { EranCleaningPaymentControl } from "@/components/EranCleaningPayment";
import { isMike20427, isMikePestRange, ownerSchedule } from "@/lib/reporting/owner-schedule";
import { pmcPercent } from "@/lib/reporting/formulas";
import type { CleaningPaymentSplit } from "@/lib/eran-cleaning";
import { OwnerPasswordCopy } from "@/components/OwnerPasswordCopy";
import { OwnerMessenger } from "@/components/OwnerMessenger";
import { AdminIncome } from "@/components/AdminIncome";
import { OwnerPortal } from "@/components/OwnerPortal";
import { SimpleReportsPage } from "@/components/SimpleReportsPage";
import { TaxHistory } from "@/components/TaxHistory";
import { TaxesPage, TaxProgressBar } from "@/components/TaxesPage";
import { ToolBox, ToolBoxNav } from "@/components/ToolBox";
import { StatementDelivery } from "@/components/StatementDelivery";
import { AnnualSourceUploads, annualPreviewStorage } from "@/components/AnnualSourceUploads";
import { annualOwnerDisplayName, annualOwnerPickerLabel, eligibleForAnnual1099 } from "@/lib/reporting/annual-source-import";
import { griAssignedProperties, ownerPortalProperties, reportPropertyChoices, reportYearChoices, sameProperty } from "@/lib/reporting/report-options";
import { ownerReportReservationQuery } from "@/lib/reporting/reservation-query";
import { pmcFractionFromInput, percentPointsFromInput, storedPmcFraction } from "@/lib/reporting/rates";
import type { ReportKey, SessionUser } from "@/lib/types";

type Owner = {
  grossViewEnabled?: boolean;
  _id: string;
  name: string;
  portalGreetingName?: string;
  mailingAddress?: string;
  phone?: string;
  w9LegalName?: string;
  managementStartMonth?: string;
  projectedRevenue?: number;
  propertyRevenueProjections?: { property: string; amount: number }[];
  w9BusinessName?: string;
  w9TinType?: "EIN" | "SSN";
  w9TinLast4?: string;
  archived?: boolean;
  email?: string;
  type: "draft" | "payout" | "split";
  percent?: number;
  splitOwnerPercent?: number;
  salesFeePercent?: number;
  cleaningFee?: number;
  propertyOwnerStayCleaningFees?: { property: string; amount: number }[];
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
  dateRangeRecurringCharges?: import("@/lib/types").DateRangeCharge[];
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
  street2?: string;
  unitType?: string;
  unit?: string;
  municipalityCode?: string;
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
  achReview?: import("@/lib/reporting/ach-records").Review;
  achLedger?: import("@/lib/reporting/annual-source-import").AnnualAchEntry[];
  cleaningSplit?: CleaningPaymentSplit;
  title: string;
  periodLabel: string;
  html: string;
  summary: Record<string, string | number>;
};

type SavedReportResponse = {
  savedReport: SavedReport;
};

type EmailDraft = {
  accountant?: boolean;
  monthlyStatement?: boolean;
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

type ArchivedStatement = {
  year: number;
  month: number;
  locked: boolean;
  periodLabel: string;
  shareId: string;
  shareAvailable: boolean;
};

type TabKey = "manageUsers" | "messenger" | "announcements" | "ownerEmail" | "closeouts" | "monthlyTaxArchive" | "legacyStatements" | "legacySummary" | "statementArchive" | "reports" | "taxes" | "taxTest" | "taxHistory" | "simpleReports" | "income" | "owners" | "expenses" | "saved" | "settings" | "archive" | "taxSettings" | "toolSettings" | "vendorSettings" | "expenseTypeSettings";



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
  portalGreetingName: "",
  mailingAddress: "",
  w9LegalName: "",
  w9BusinessName: "",
  w9TinType: "",
  w9Tin: "",
  email: "",
  type: "draft",
  percent: "0",
  managementStartMonth: "",
  projectedRevenue: "",
  propertyRevenueProjections: {} as Record<string, string>,
  splitOwnerPercent: "0",
  salesFeePercent: "0",
  cleaningFee: "0",
  propertyOwnerStayCleaningFees: {} as Record<string, string>,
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
  street2: "",
  unitType: "",
  unit: "",
  municipalityCode: "",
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
  const [unreadPortalRequests, setUnreadPortalRequests] = useState(0);
  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    let requestNumber = 0;
    const refresh = async () => {
      const currentRequest = ++requestNumber;
      try {
        const response = await fetch("/api/owner-messenger?unread=1", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) return;
        const { unread } = await response.json();
        if (!controller.signal.aborted && currentRequest === requestNumber) setUnreadPortalRequests(Number(unread) || 0);
      } catch {
        // Keep the last known state until the next refresh.
      }
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [isAdmin]);
  if (!isAdmin) return <OwnerPortal user={user} />;

  const [tab, setTab] = useState<TabKey | null>(user.role === "admin" ? null : "reports");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileMenuButton = useRef<HTMLButtonElement>(null);

  function selectDashboardPage(next: TabKey | null) {
    setTab(next);
    if (mobileNavOpen) {
      setMobileNavOpen(false);
      window.scrollTo({ top: 0 });
      mobileMenuButton.current?.focus({ preventScroll: true });
    }
  }

  const [archiveOwnerId, setArchiveOwnerId] = useState("");
  const [statementArchive, setStatementArchive] = useState<{
    ownerId: string;
    entries?: ArchivedStatement[];
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (tab !== "statementArchive" || !archiveOwnerId) return;
    const controller = new AbortController();
    void api<{ entries: ArchivedStatement[] }>(
      `/api/admin/statement-archive?ownerId=${encodeURIComponent(archiveOwnerId)}`,
      { signal: controller.signal }
    ).then(
      ({ entries }) => {
        if (!controller.signal.aborted) setStatementArchive({ ownerId: archiveOwnerId, entries });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setStatementArchive({
            ownerId: archiveOwnerId,
            error: error instanceof Error ? error.message : "Unable to load the statement archive."
          });
        }
      }
    );
    return () => controller.abort();
  }, [tab, archiveOwnerId]);

  const [openNav, setOpenNav] = useState<TabKey[]>(isAdmin ? ["reports", "simpleReports", "messenger"] : ["reports", "simpleReports", "statementArchive"]);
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
  const [propertyEditingId, setPropertyEditingId] = useState("");
  const [vendorEditingId, setVendorEditingId] = useState("");
  const [expenseTypeEditingId, setExpenseTypeEditingId] = useState("");
  const [ownerForm, setOwnerForm] = useState(freshOwnerForm);
  const [showNewPortalPassword, setShowNewPortalPassword] = useState(false);
  useEffect(() => {
    if (!ownerForm.portalPassword) setShowNewPortalPassword(false);
  }, [ownerForm.portalPassword]);
  const projectionProperties = reportPropertyChoices(griAssignedProperties({
    name: ownerForm.name,
    properties: parseFormArray<string>(ownerForm.properties).filter((property) => typeof property === "string")
  }));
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
  const [closeoutPeriod, setCloseoutPeriod] = useState({ month: reportForm.month, year: reportForm.year });
  const [closeoutMonthChoice, setCloseoutMonthChoice] = useState("");
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [propertyForm, setPropertyForm] = useState(emptyPropertyForm);
  const [propertySaveStatus, setPropertySaveStatus] = useState<{ name: string; text: string; error?: boolean } | null>(null);
  const [vendorForm, setVendorForm] = useState(emptyVendorForm);
  const [expenseTypeForm, setExpenseTypeForm] = useState(emptyExpenseTypeForm);
  const [manageExpenseLists, setManageExpenseLists] = useState(false);
  const [reservationProperties, setReservationProperties] = useState<string[]>([]);
  const [loadedReport, setCurrentReport] = useState<ReportResponse | null>(null);
  const [annualBatch, setAnnualBatch] = useState<{
    year: string; completed: number; total: number; reports?: Record<string, ReportResponse>;
  }>();
  const annualBatchRequestId = useRef(0);
  const adminAnnual = isAdmin && tab === "reports" && reportForm.reportKey === "1099";
  const [showArchivedAnnual, setShowArchivedAnnual] = useState(false);
  const [showArchivedSettings, setShowArchivedSettings] = useState(false);
  const annualOwners = useMemo(() => owners.filter((owner) => eligibleForAnnual1099(owner.name)), [owners]);
  const activeAnnualOwners = useMemo(() => annualOwners.filter((owner) => !owner.archived), [annualOwners]);
  const archivedAnnualOwners = useMemo(() => annualOwners.filter((owner) => owner.archived), [annualOwners]);
  const annualRecipients = useMemo(() => showArchivedAnnual
    ? [...activeAnnualOwners, ...archivedAnnualOwners]
    : activeAnnualOwners, [activeAnnualOwners, archivedAnnualOwners, showArchivedAnnual]);
  const [accountantOwnerIds, setAccountantOwnerIds] = useState<string[]>([]);
  const accountantOwners = annualOwners.filter(owner => accountantOwnerIds.includes(owner._id));
  const annualAchOwners = useMemo(() => annualOwners.map((owner) => ({
    ...owner, properties: ownerPortalProperties(owner)
  })), [annualOwners]);
  const [annualUploadTarget, setAnnualUploadTarget] = useState<HTMLDivElement | null>(null);
  const [annualPaymentTarget, setAnnualPaymentTarget] = useState<HTMLDivElement | null>(null);
  const [annualTotalsTarget, setAnnualTotalsTarget] = useState<HTMLDivElement | null>(null);
  const activeAnnualBatch = annualBatch?.year === reportForm.year ? annualBatch : undefined;
  const annualReports = activeAnnualBatch?.reports;
  const currentReport = useMemo(() => {
    if (!adminAnnual) return loadedReport;
    if (selectedOwnerId) return annualReports?.[selectedOwnerId] || null;
    const all = annualReports?.[""];
    if (!all) return null;
    return { ...all, html: annualRecipients.flatMap((owner) => {
      const report = annualReports[owner._id];
      return report ? [`<section class="view-band" data-annual-owner="${owner._id}">${report.html}</section>`] : [];
    }).join("") };
  }, [adminAnnual, annualRecipients, annualReports, loadedReport, selectedOwnerId]);
  const [taxIdDisplay, setTaxIdDisplay] = useState<{ ownerId: string; type: "EIN" | "SSN"; value: string } | null>(null);
  const [taxIdError, setTaxIdError] = useState("");
  const readTaxId = useCallback(async (ownerId: string) => {
    const { taxId } = await api<{ taxId: { type: "EIN" | "SSN"; value: string } | null }>(
      `/api/owners/${ownerId}?w9=full`);
    return taxId && { ownerId, ...taxId };
  }, []);
  useEffect(() => {
    setTaxIdDisplay(null);
    setTaxIdError("");
    if (!adminAnnual || !selectedOwnerId) return;
    let active = true;
    void readTaxId(selectedOwnerId).then((value) => {
      if (active) setTaxIdDisplay(value);
    }).catch((error: unknown) => {
      if (active) setTaxIdError(error instanceof Error ? error.message : "The owner tax ID could not be loaded.");
    });
    return () => { active = false; };
  }, [adminAnnual, selectedOwnerId, readTaxId]);
  const [generatedSelection, setGeneratedSelection] = useState("");
  const reportSelection = JSON.stringify([isAdmin ? selectedOwnerId : user.ownerId, reportForm]);
  const selectionChanged = !adminAnnual && Boolean(generatedSelection && generatedSelection !== reportSelection);
  const statementHtml = useMemo(() => {
    const html = styleReportTables(currentReport?.html || "");
    const owner = owners.find((item) => item._id === selectedOwnerId);
    if (!adminAnnual || !html || typeof DOMParser === "undefined") return { __html: html };
    const document = new DOMParser().parseFromString(html, "text/html");
    document.querySelectorAll(".annual-property-breakdown").forEach((section) => section.remove());
    document.querySelectorAll('.annual-payout-receipt[aria-label="Annual payout receipt"]').forEach((receipt) => {
      receipt.querySelectorAll("dt").forEach((label) => {
        if (label.textContent?.trim() === "Total Gross payout") label.parentElement?.classList.add("annual-total-gross-payout");
      });
    });
    document.querySelectorAll(".property-performance").forEach((section) =>
      section.classList.add("annual-payout-receipt", "annual-performance-summary"));
    document.querySelectorAll<HTMLTableElement>(".property-performance-table table").forEach((table) => {
      if (table.tFoot || table.tHead?.rows[0]?.cells.length !== 4) return;
      const rows = Array.from(table.tBodies[0]?.rows || []);
      if (!rows.length) return;
      const amounts = (column: number) => rows.map((row) => {
        const amount = row.cells[column]?.textContent?.trim() || "";
        return /^-?\$[\d,]+\.\d{2}$/.test(amount) ? Math.round(Number(amount.replace(/[$,]/g, "")) * 100) : null;
      });
      const targets = amounts(1);
      const actual = amounts(2);
      if (actual.some((amount) => amount === null)) return;
      const sum = (values: (number | null)[]) => values.reduce<number>((total, amount) => total + (amount ?? 0), 0);
      const gross = sum(actual);
      const projected = sum(targets);
      const difference = gross - projected;
      const footer = table.createTFoot().insertRow();
      const label = document.createElement("th");
      label.scope = "row";
      label.textContent = "Total";
      footer.append(label);
      footer.insertCell().textContent = projected > 0 ? money(projected / 100) : "—";
      footer.insertCell().textContent = money(gross / 100);
      footer.insertCell().textContent = targets.every((amount) => amount !== null && amount > 0)
        ? `${difference > 0 ? "+" : ""}${money(difference / 100)}` : "—";
    });
    document.querySelectorAll(".annual-report-hero > h1").forEach((heading) => {
      heading.textContent = "Annual Owner Summary";
      heading.parentElement?.prepend(heading);
    });
    const details = document.querySelector(".annual-owner-details");
    if (!details || !owner) return { __html: document.body.innerHTML };
    const name = details.querySelector("strong");
    if (!name) return { __html: document.body.innerHTML };
    name.textContent = annualOwnerDisplayName(owner);
    const dba = owner.w9BusinessName?.trim();
    details.querySelector(".annual-owner-dba")?.remove();
    if (dba && name.nextElementSibling?.textContent?.trim() === dba) name.nextElementSibling.remove();
    details.querySelector(".annual-owner-tax-id")?.remove();
    const taxId = adminAnnual && taxIdDisplay?.ownerId === selectedOwnerId ? taxIdDisplay : null;
    if (taxId && /^(?:\d{2}-\d{7}|\d{3}-\d{2}-\d{4})$/.test(taxId.value)) {
      const line = document.createElement("div");
      line.textContent = `${taxId.type} ${taxId.value}`;
      (details.querySelector(".annual-owner-mailing-address") || name).after(line);
    }
    if (dba && dba !== annualOwnerDisplayName(owner)) {
      const line = document.createElement("div");
      line.textContent = `DBA ${dba}`;
      name.after(line);
    }
    return { __html: document.body.innerHTML };
  }, [adminAnnual, currentReport?.html, owners, selectedOwnerId, taxIdDisplay]);
  const [currentSavedReport, setCurrentSavedReport] = useState<SavedReport | null>(null);
  const [emailDraft, setEmailDraft] = useState<EmailDraft | null>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [statementEdit, setStatementEdit] = useState<StatementEdit | null>(null);
  const [statementLock, setStatementLock] = useState<StatementLockState | null>(null);
  const [emailConfirm, setEmailConfirm] = useState(false);
  const [delivery, setDelivery] = useState<{ year: number; month: number; ownerId?: string } | null>(null);
  const reportPreviewRef = useRef<HTMLDivElement | null>(null);
  const reportRequestId = useRef(0);
  const statementScroll = useRef<{ top: number; left: number } | null>(null);
  const [statementRowStatus, setStatementRowStatus] = useState("");

  const visibleOwners = useMemo(() => owners.filter((owner) => !owner.archived && !isAggregateOwner(owner)), [owners]);
  const archivedOwners = owners.filter((owner) => owner.archived && !isAggregateOwner(owner));
  const reportSupportsFullYear = reportForm.reportKey === "income" || reportForm.reportKey === "gri" || reportForm.reportKey === "1099";
  const reportRequiresFullYear = reportForm.reportKey === "1099";
  const reportUsesDateRange = reportForm.reportKey === "splitCleaning";
  const reportSupportsPropertyFilter = reportForm.reportKey === "income" || reportForm.reportKey === "gri";
  const reportRequiresProperty = reportForm.reportKey === "gri";
  const selectedOwner = useMemo(
    () => (adminAnnual ? annualRecipients : tab === "owners" && showArchivedSettings ? owners : visibleOwners).find((owner) => owner._id === selectedOwnerId),
    [adminAnnual, annualRecipients, owners, tab, showArchivedSettings, visibleOwners, selectedOwnerId]
  );
  const reportPropertyOptions = useMemo(() => {
    const assigned = reportPropertyChoices(selectedOwner?.properties || []);
    if (assigned.length) return assigned;
    const expenseNames = expenses
      .filter((expense) => String(expense.ownerId) === String(selectedOwner?._id || ""))
      .map((expense) => expense.property);
    return reportPropertyChoices(reservationProperties, expenseNames);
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
      const selectableOwners = (adminAnnual && showArchivedAnnual) || (tab === "owners" && showArchivedSettings) ? ownerData.owners : visibleOwnerData;
      if (isAdmin && tab === "reports" && reportForm.reportKey === "statement" &&
          !visibleOwnerData.some((owner) => owner._id === selectedOwnerId) && visibleOwnerData[0]) {
        const ownerId = visibleOwnerData[0]._id;
        setSelectedOwnerId(ownerId);
        await runReport({ ownerId });
      } else if (selectedOwnerId && !selectableOwners.some((owner) => owner._id === selectedOwnerId)) setSelectedOwnerId("");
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
    const schedule = ownerSchedule(owner);
    return {
      name: owner.name || "",
      portalGreetingName: owner.portalGreetingName || "",
      mailingAddress: owner.mailingAddress || "",
      w9LegalName: owner.w9LegalName || "",
      w9BusinessName: owner.w9BusinessName || "",
      w9TinType: owner.w9TinType || "",
      w9Tin: "",
      email: owner.email || "",
      type: owner.type || "draft",
      percent: String(storedPmcFraction(owner.percent)),
      managementStartMonth: schedule.startMonth,
      projectedRevenue: owner.projectedRevenue ? String(owner.projectedRevenue) : "",
      propertyRevenueProjections: Object.fromEntries((owner.propertyRevenueProjections || []).map(({ property, amount }) => [property, String(amount)])),
      splitOwnerPercent: String(owner.splitOwnerPercent || 0),
      salesFeePercent: String(owner.salesFeePercent || 0),
      cleaningFee: String(owner.cleaningFee || 0),
      propertyOwnerStayCleaningFees: Object.fromEntries((owner.propertyOwnerStayCleaningFees || []).map(({ property, amount }) => [property, String(amount)])),
      guestyReportUrl: owner.guestyReportUrl || "",
      guestyAllPropertiesUrl: owner.guestyAllPropertiesUrl || "",
      properties: stringify(owner.properties),
      portalPassword: "",
      recurringCharges: stringify(owner.recurringCharges),
      monthlyRecurringCharges: stringify(owner.monthlyRecurringCharges),
      specificDateRecurringCharges: stringify(owner.specificDateRecurringCharges),
      dateRangeRecurringCharges: stringify(schedule.ranges),
      cleaningCaps: stringify(owner.cleaningCaps),
      taxFlags: new Set(Object.entries(owner.taxFlags || {}).filter(([, enabled]) => enabled).map(([flag]) => flag))
    };
  }

  function editOwner(owner: Owner) {
    setSelectedOwnerId(owner._id);
    setPropertyEditingId("");
    setPropertyForm(emptyPropertyForm);
    setCreatingOwner(false);
    setOwnerEditingId(owner._id);
    setOwnerForm(ownerToForm(owner));
    setTab("owners");
  }

  function createOwner() {
    setPropertyEditingId("");
    setPropertyForm(emptyPropertyForm);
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
        managementStartMonth: ownerForm.managementStartMonth,
        projectedRevenue: Number(ownerForm.projectedRevenue),
        propertyRevenueProjections: Object.entries(ownerForm.propertyRevenueProjections)
          .filter(([property, amount]) => amount !== "" && projectionProperties.some((name) => sameProperty(property, name)))
          .map(([property, amount]) => ({ property, amount: Number(amount) })),
        splitOwnerPercent: percentPointsFromInput(ownerForm.splitOwnerPercent, "Split owner percent"),
        salesFeePercent: percentPointsFromInput(ownerForm.salesFeePercent, "Sales fee percent"),
        cleaningFee: Number(ownerForm.cleaningFee || 0),
        propertyOwnerStayCleaningFees: Object.entries(ownerForm.propertyOwnerStayCleaningFees)
          .filter(([property, amount]) => amount !== "" && projectionProperties.some((name) => sameProperty(property, name)))
          .map(([property, amount]) => ({ property, amount: Number(amount) })),
        guestyReportUrl: ownerForm.guestyReportUrl,
        portalGreetingName: ownerForm.portalGreetingName,
        mailingAddress: ownerForm.mailingAddress,
        w9LegalName: ownerForm.w9LegalName,
        w9BusinessName: ownerForm.w9BusinessName,
        w9TinType: ownerForm.w9TinType || undefined,
        w9Tin: ownerForm.w9Tin || undefined,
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
      setOwners((current) => current.some((item) => item._id === result.owner._id)
        ? current.map((item) => item._id === result.owner._id ? result.owner : item) : [...current, result.owner]);
      setOwnerForm(ownerToForm(result.owner));
      setSelectedOwnerId(result.owner._id);
      setOwnerSaveStatus({ id: result.owner._id, error: false, text: ownerForm.portalPassword ? "Owner settings and new portal password saved." : "Owner settings saved." });
      await loadData();
    } catch (err) {
      setOwnerSaveStatus({ id: ownerEditingId, error: true, text: err instanceof Error ? err.message : "Unable to save owner." });
    } finally {
      setBusy("");
    }
  }

  async function saveOwnerW9() {
    if (!ownerEditingId) return;
    setBusy("owner-w9");
    setOwnerSaveStatus(null);
    try {
      const { owner } = await api<{ owner: Owner }>(`/api/owners/${ownerEditingId}`, {
        method: "PATCH",
        body: JSON.stringify({ w9LegalName: ownerForm.w9LegalName, w9BusinessName: ownerForm.w9BusinessName,
          w9TinType: ownerForm.w9TinType || undefined, w9Tin: ownerForm.w9Tin || undefined })
      });
      setOwners((current) => current.map((item) => item._id === owner._id ? owner : item));
      setOwnerForm((current) => ({ ...current, w9LegalName: owner.w9LegalName || "", w9BusinessName: owner.w9BusinessName || "",
        w9TinType: owner.w9TinType || "", w9Tin: "" }));
      setTaxIdDisplay(null);
      setOwnerSaveStatus({ id: owner._id, error: false, text: "W-9 information saved." });
    } catch (error) {
      setOwnerSaveStatus({ id: ownerEditingId, error: true, text: error instanceof Error ? error.message : "W-9 information could not be saved." });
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

  function openExpenseDialog(property?: string) {
    setExpenseEditingId("");
    setExpenseFile(null);
    setExpenseDialogError("");
    setManageExpenseLists(false);
    setExpenseForm({
      ...emptyExpenseForm,
      property: property || (reportPropertyOptions.includes(reportForm.property)
        ? reportForm.property
        : reportPropertyOptions.length === 1 ? reportPropertyOptions[0] : "OWNER"),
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
    const previous = expenses.find((expense) => expense._id === expenseEditingId);
    const refreshStatement = tab === "reports" && reportForm.reportKey === "statement" && !statementLock?.locked &&
      (((reportForm.month === "full-year" || reportForm.month === expenseForm.month) && reportForm.year === expenseForm.year) ||
        (previous && (reportForm.month === "full-year" || Number(reportForm.month) === previous.month) && Number(reportForm.year) === previous.year));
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
    const expense = expenses.find((item) => item._id === id);
    try {
      await api(`/api/expenses/${id}`, { method: "DELETE" });
      await loadData();
      if (tab === "reports" && reportForm.reportKey === "statement" && !statementLock?.locked &&
        expense?.ownerId === selectedOwnerId && expense.month === Number(reportForm.month) && expense.year === Number(reportForm.year)) {
        await runReport({ preservePosition: true });
      }
      flash("Expense deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete expense.");
    }
  }

  async function generateReport(event: React.FormEvent) {
    event.preventDefault();
    if (adminAnnual) return;
    await runReport();
  }

  async function runReport(overrides?: { reportKey?: ReportKey; month?: string; year?: string; ownerId?: string; preservePosition?: boolean }) {
    const requestId = ++reportRequestId.current;
    const reportKey = overrides?.reportKey || reportForm.reportKey;
    const monthField = overrides?.month || reportForm.month;
    const yearField = overrides?.year || reportForm.year;
    const ownerId = overrides?.ownerId ?? selectedOwnerId;
    const property = reportKey === "statement" || reportKey === "summary" ? "" : reportForm.property;
    if (reportKey === "statement") setCloseoutPeriod({ month: monthField, year: yearField });
    if (overrides) {
      setReportForm((current) => ({
        ...current,
        reportKey,
        month: monthField,
        year: yearField,
        property
      }));
    }
    setBusy("report");
    setError("");
    setEmailConfirm(false);
    if (!overrides?.preservePosition) {
      setStatementRowStatus("");
    }
    try {
      const month = monthField === "full-year" ? undefined : Number(monthField);
      const { startDate, endDate, ...form } = reportForm;
      const body = {
        ...form,
        reportKey,
        ...(reportKey === "summary" ? { summaryView: "ach" } : {}),
        ...(reportKey === "1099" ? { current1099: true } : {}),
        property,
        ...(reportKey === "splitCleaning" ? { startDate, endDate } : {}),
        ownerId,
        month: reportKey === "splitCleaning" ? undefined : month,
        year: Number(yearField)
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
      setGeneratedSelection(JSON.stringify([ownerId, { ...reportForm, reportKey, month: monthField, year: yearField, property }]));
      setCurrentReport(data.report);
      if (reportKey === "statement" && month) {
        setStatementLock({
          ownerId,
          year: Number(yearField),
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

  function chooseStatementOwner(ownerId: string) {
    setSelectedOwnerId(ownerId);
    if (isAdmin && reportForm.reportKey === "1099") return;
    if (ownerId || reportForm.reportKey === "summary" || (isAdmin && reportForm.reportKey === "1099")) {
      void runReport({ ownerId });
      return;
    }
    reportRequestId.current++;
    setBusy("");
    setCurrentReport(null);
    setStatementLock(null);
    setGeneratedSelection("");
  }

  const processAnnualOwners = useCallback(async () => {
    const requestId = ++annualBatchRequestId.current;
    const year = reportForm.year;
    const recipients = annualRecipients;
    if (!recipients.length) return;
    setError("");
    setAnnualBatch({ year, completed: 0, total: recipients.length });
    const reports: Record<string, ReportResponse> = {};
    for (const [index, owner] of recipients.entries()) {
      if (annualBatchRequestId.current !== requestId) return;
      try {
        const { report } = await api<{ report: ReportResponse }>("/api/reports", {
          method: "POST",
          body: JSON.stringify({ reportKey: "1099", current1099: true, year: Number(year), ownerId: owner._id })
        });
        reports[owner._id] = report;
      } catch {
        const name = owner.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
        reports[owner._id] = { title: owner.name, periodLabel: year, summary: {}, html: `<p>${name} · Annual data could not be loaded.</p>` };
      }
      if (annualBatchRequestId.current !== requestId) return;
      setAnnualBatch((current) => current?.year === year ? { ...current, completed: index + 1 } : current);
    }
    reports[""] = {
      title: `${year} Annual Owner Summaries`, periodLabel: year, summary: {},
      html: recipients.map((owner) => `<section class="view-band">${reports[owner._id].html}</section>`).join("")
    };
    setAnnualBatch((current) => current?.year === year ? { ...current, reports } : current);
  }, [annualRecipients, reportForm.year]);

  // Never restore rendered financial figures from a previous browser session.
  // A change of year or archived-owner scope invalidates the entire pending batch.
  const cancelAnnualBatch = useCallback(() => { annualBatchRequestId.current++; }, []);
  useEffect(() => {
    if (!adminAnnual || !annualRecipients.length) return;
    void processAnnualOwners();
    return cancelAnnualBatch;
  }, [adminAnnual, annualRecipients, processAnnualOwners, cancelAnnualBatch]);

  function stepStatementPeriod(monthDelta: number, yearDelta = 0) {
    const date = new Date(Number(reportForm.year) + yearDelta, Number(reportForm.month) - 1 + monthDelta, 1);
    if (!reportYearOptions.includes(date.getFullYear())) return;
    const month = String(date.getMonth() + 1);
    const year = String(date.getFullYear());
    setCloseoutPeriod({ month, year });
    if (selectedOwnerId) void runReport({ month, year });
    else setReportForm((current) => ({ ...current, month, year }));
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
    const effectiveDate = dateInputValue(current.checkIn || "") || `${reportForm.year}-${reportForm.month.padStart(2, "0")}-01`;
    const pmcRate = pmcPercent(selectedOwner, effectiveDate);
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


  async function downloadPdf() {
    try {
      setBusy("pdf");
      const shareId = permanentShareId() || (await ensureSavedReport())?.shareId;
      if (!shareId) return;
      const link = document.createElement("a");
      link.href = `/api/reports/pdf/${shareId}${reportForm.reportKey === "statement" ? "?ownerCopy=1" : ""}`;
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
        window.open(`${window.location.origin}/print/${shareId}?print=1&ownerCopy=1`, "_blank", "noopener,noreferrer");
        return;
      }
      const saved = await ensureSavedReport();
      if (!saved) return;
      window.open(`${printLink(saved)}?print=1${reportForm.reportKey === "statement" ? "&ownerCopy=1" : ""}`, "_blank", "noopener,noreferrer");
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

  async function export1099Review(ownerId: string, print = false, includeTaxId = true, publish = false, ownerCopy = true, annualSend?: { ownerIds: string[]; subject: string; message: string; accountant: true; confirmed: true; fullIdsConfirmed: true; to: string }) {
    const viewer = print ? window.open("about:blank", "_blank") : null;
    if (print && !viewer) {
      setError("Allow pop-ups to open the annual report for printing.");
      return;
    }
    if (viewer) viewer.opener = null;
    setBusy("1099-review-pdf");
    setError("");
    try {
      const year = reportForm.year;
      const savedWaivers = await annualPreviewStorage<Record<string, number>>(JSON.stringify([user.id, year, "ach-waivers"]));
      const achWaivers = ownerId ? { [ownerId]: savedWaivers?.[ownerId] } : savedWaivers;
      const response = await fetch(publish ? "/api/reports" : `/api/reports?format=pdf${includeTaxId ? "&taxId=full" : ""}${ownerCopy ? "&ownerCopy=1" : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportKey: "1099", current1099: true, year: Number(year), ownerId, achWaivers, includeArchived: showArchivedAnnual, publishAnnual: publish || undefined, annualSend })
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        const message = publish || annualSend || failure?.code === "OWNER_W9_UNAVAILABLE" ? failure?.error : undefined;
        throw new Error(message || (publish ? "Unable to publish the annual summary." : "Unable to prepare the annual review PDF."));
      }
      if (annualSend) {
        if (!(await response.json()).sent) throw new Error("Delivery unconfirmed. Check Gmail Sent before retrying.");
        return true;
      }
      if (publish) return true;
      const url = URL.createObjectURL(await response.blob());
      if (viewer) {
        viewer.location.replace(url);
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.download = `annual-review-${reportForm.year}${ownerId ? "" : "-all-owners"}.pdf`;
        link.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      viewer?.close();
      setError(error instanceof Error ? error.message : "Unable to prepare the annual review.");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function openAccountantEmail() {
    setError("");
    setBusy("accountant-list");
    try {
      const { ownerIds } = await api<{ ownerIds: string[] }>("/api/reports", { method: "POST",
        body: JSON.stringify({ reportKey: "1099", current1099: true, accountantList: true, year: Number(reportForm.year) }) });
      if (!ownerIds.length) throw new Error("No eligible annual summaries for this year.");
      if (ownerIds.some(id => !annualOwners.some(owner => owner._id === id))) throw new Error("Refresh the owner list before sending.");
      setAccountantOwnerIds(ownerIds);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not load accountant owner list.");
      return;
    } finally {
      setBusy("");
    }
    setEmailDraft({
      accountant: true,
      to: accountantEmail,
      subject: `Ocean Vacations annual owner summaries for ${reportForm.year}`,
      message: `Hi Anastasia,\n\nAttached are the net annual owner summaries for ${reportForm.year}.\n\nThank you,\nOcean Vacations`,
      reportLink: ""
    });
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
        monthlyStatement,
        subject: `Your Ocean Vacations ${reportForm.reportKey === "splitCleaning" ? "Cleaning Fee Report" : "Statement"} is Ready`,
        message: reportForm.reportKey === "splitCleaning"
          ? `${greetOwner("", selectedOwner?.name || "", selectedOwner?.portalGreetingName).trim()}\n\nHere is your cleaning-fee report for ${currentReport?.periodLabel || `${reportForm.startDate} - ${reportForm.endDate}`}.\n\nThank you,\nOcean Vacations.`
          : `${greetOwner("", selectedOwner?.name || "", selectedOwner?.portalGreetingName).trim()}\n\nHere is your statement for ${periodLabel || currentReport?.periodLabel || (reportForm.month === "full-year" ? reportForm.year : `${months[Number(reportForm.month) - 1]} ${reportForm.year}`)}.\nThe transfer will be processed on ${nextTransferDate()}.\n\nThank you,\nOcean Vacations.`,
        reportLink: link
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to prepare email.");
    } finally {
      setBusy("");
    }
  }

  const batchMonth = Number(closeoutMonthChoice || closeoutPeriod.month) || 0;
  const batchYear = Number(closeoutPeriod.year);
  async function sendEmailDraft() {
    if (!emailDraft) return;
    if (emailDraft.monthlyStatement) {
      setBusy("email");
      setError("");
      try {
        await api("/api/statement-delivery", { method: "POST", body: JSON.stringify({
          action: "draft", ownerId: selectedOwnerId, year: Number(reportForm.year), month: Number(reportForm.month),
          template: { subject: emailDraft.subject, message: emailDraft.message }
        }) });
        setEmailDraft(null);
        window.location.assign("https://mail.google.com/mail/?authuser=oceanvacationsmb%40gmail.com#drafts");
      } catch (error) {
        setError(error instanceof Error ? error.message : "Could not prepare the statement email.");
      } finally {
        setBusy("");
      }
      return;
    }
    if (emailDraft.accountant) {
      const to = emailDraft.to.trim().toLowerCase();
      if (to !== accountantEmail && to !== testEmail) return setError("Use the saved accountant address or " + testEmail + " for a test.");
      const pending = accountantOwners.filter(o => !o.w9TinType || !o.w9TinLast4).map(o => o.name);
      if (!window.confirm(`Send the combined ${reportForm.year} net annual PDF for ${accountantOwners.length} owners including ${accountantOwners.filter(o => o.archived).length} inactive to ${to} now? The attachment contains full SSNs and EINs, including in test emails.${pending.length ? "\nIncluded pending W-9 review: " + pending.join(", ") : ""}`)) return;
      if (await export1099Review("", false, false, false, true,
        { accountant: true, confirmed: true, fullIdsConfirmed: true, ownerIds: accountantOwnerIds, to, subject: emailDraft.subject, message: emailDraft.message })) {
        setEmailDraft(null);
        flash("Annual summaries sent to " + to);
      }
      return;
    }
    if (!emailDraft.reportLink) return;
    const body = emailDraft.reportLink ? `${emailDraft.message}\n\nReport link:\n${emailDraft.reportLink}` : emailDraft.message;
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
    if (action === "add-expense") {
      const property = button.dataset.reportProperty;
      if (isAdmin && property && !statementLock?.locked) openExpenseDialog(property);
      return;
    }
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
      const rateChanged = selectedOwner && pmcPercent(selectedOwner, dateInputValue(String(values.checkIn || ""))) !==
        pmcPercent(selectedOwner, dateInputValue(statementEdit.originalValues.checkIn || ""));
      if (values.nights !== undefined) values.nights = Number(values.nights) || 0;
      for (const key of ["grossPayout", "cleaningFee", "netAcc", "vrboWebsiteFee", "pmc", "ownerPayout", "amountDue", "ownerStay"]) {
        if (values[key] !== undefined) values[key] = moneyToNumber(String(values[key] || "0"));
      }
      if (accommodationChanged || rateChanged || statementEdit.isNew || (!statementEdit.isOwnerStay && ["grossPayout", "cleaningFee", "vrboWebsiteFee"].some((key) =>
        values[key] !== undefined && Number(values[key]) !== moneyToNumber(statementEdit.originalValues[key] || "0")))) {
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
    setPropertySaveStatus(null);
    try {
      const flags = Object.fromEntries(Array.from(new Set([...propertyForm.taxFlags, "SC"])).map((flag) => [flag, true]));
      const { property: savedProperty } = await api<{ property: Property }>(propertyEditingId ? `/api/properties/${propertyEditingId}` : "/api/properties", {
        method: propertyEditingId ? "PATCH" : "POST",
        body: JSON.stringify({
          name: propertyForm.name,
          reportAddress: propertyForm.reportAddress,
          street: propertyForm.street,
          street2: propertyForm.street2,
          unitType: propertyForm.unitType,
          unit: propertyForm.unit,
          municipalityCode: propertyForm.municipalityCode,
          city: propertyForm.city,
          state: propertyForm.state,
          postalCode: propertyForm.postalCode,
          managedFrom: propertyForm.managedFrom,
          managedTo: propertyForm.managedTo,
          jurisdictionId: propertyForm.jurisdictionId,
          municipality: propertyForm.municipality,
          excludeFromTaxReport: propertyForm.excludeFromTaxReport,
          ...(selectedOwner?.type === "payout" ? { taxFlags: flags } : {})
        })
      });
      setPropertyEditingId(savedProperty._id);
      setPropertyForm(current => ({ ...current, ...propertyTaxLocation(savedProperty), reportAddress: savedProperty.reportAddress || "" }));
      await loadData();
      setPropertySaveStatus({ name: savedProperty.name, text: selectedOwner?.type === "payout" ? `Tax settings saved. Municipality / county code: ${savedProperty.municipalityCode || "Not confirmed"}.` : "Property address saved." });
      flash(propertyEditingId ? "Property updated." : "Property saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save property.");
      setPropertySaveStatus({ name: propertyForm.name, text: err instanceof Error ? err.message : "Unable to save property.", error: true });
    } finally {
      setBusy("");
    }
  }

  function loadPropertySettings(propertyName: string) {
    setPropertySaveStatus(null);
    const property = taxProperties.find((item) => sameProperty(item.name, propertyName));
    if (!property) return;
    const location = propertyTaxLocation(property);
    setPropertyEditingId(property._id);
    setPropertyForm({
      name: property.name,
      reportAddress: property.reportAddress || "",
      street: location.street,
      street2: location.street2,
      unitType: location.unitType,
      unit: location.unit,
      municipalityCode: location.municipalityCode,
      city: location.city,
      state: location.state,
      postalCode: location.postalCode,
      managedFrom: property.managedFrom || "",
      managedTo: property.managedTo || "",
      jurisdictionId: property.jurisdictionId || "",
      municipality: property.municipality || "",
      excludeFromTaxReport: Boolean(property.excludeFromTaxReport),
      taxFlags: new Set(Object.entries(property.taxFlags || {}).filter(([, enabled]) => enabled).map(([flag]) => flag))
    });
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
        (isAdmin ? expense.ownerId === selectedOwnerId : !selectedOwnerId || expense.ownerId === selectedOwnerId) &&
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
              {expenseForm.property && expenseForm.property !== "OWNER" && !reportPropertyOptions.includes(expenseForm.property) && (
                <option value={expenseForm.property}>{expenseForm.property}</option>
              )}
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

  const taxProperties: Property[] = reportPropertyChoices(selectedOwner?.properties || []).map((name) =>
    properties.find((property) => sameProperty(name, property.name)) || { _id: "", name }
  );


  const statementActive = tab === "reports" && reportForm.reportKey === "statement";
  const reportOwners = adminAnnual ? annualRecipients : visibleOwners;
  const statementOwnerIndex = reportOwners.findIndex((owner) => owner._id === selectedOwnerId);
  const summaryActive = tab === "reports" && reportForm.reportKey === "summary";
  const annual1099Active = tab === "reports" && reportForm.reportKey === "1099";
  const statementPickerActive = statementActive || summaryActive || annual1099Active;
  const adminSectionTitles: Record<TabKey, string> = {
    reports: summaryActive ? "Summary / ACH" : annual1099Active ? "Annual Owner Summary" : "Statement",
    expenses: "Expenses",
    closeouts: "Closeouts",
    taxes: "Taxes",
    taxTest: "Taxes",
    income: "PMC Report",
    messenger: "Owner Requests",
    announcements: "Announcements",
    ownerEmail: "Email",
    simpleReports: "Property Revenue",
    statementArchive: "Archive / Statements",
    monthlyTaxArchive: "Archive / Taxes",
    archive: "Archive / Properties",
    legacyStatements: "Old Version Archive / Statements",
    legacySummary: "Old Version Archive / Summary",
    taxHistory: "Old Version Archive / Taxes",
    saved: "Saved reports",
    owners: "Owner Settings",
    taxSettings: "Tax Settings",
    toolSettings: "Edit Toolbox",
    manageUsers: "Manage Users",
    settings: "App Settings",
    vendorSettings: "Vendor Settings",
    expenseTypeSettings: "Expense Types"
  };
  const reportSectionActive = isAdmin
    ? summaryActive || annual1099Active || tab === "simpleReports" || tab === "income" || tab === "taxTest"
    : tab === "simpleReports" || tab === "saved";
  const settingsSectionActive = ["settings", "owners", "manageUsers", "taxSettings", "toolSettings", "vendorSettings", "expenseTypeSettings"].some((key) => key === tab);
  const navSections: { key: TabKey; label: string; icon: typeof Home; active: boolean; links: [TabKey | "summary" | "annual1099", string][] }[] = isAdmin ? [
    { key: "reports", label: "Accounting", icon: BarChart3, active: statementActive || tab === "expenses" || tab === "closeouts",
      links: [["reports", "Statement"], ["expenses", "Expenses"], ["closeouts", "Closeouts"]] },
    { key: "simpleReports", label: "Reports", icon: FileText, active: reportSectionActive,
      links: [["taxTest", "Taxes"], ["income", "PMC Report"], ["simpleReports", "Property Revenue"], ["annual1099", "End of Year"]] },
    { key: "messenger", label: "Messages", icon: Mail, active: ["messenger", "announcements", "ownerEmail"].includes(tab ?? ""),
      links: [["messenger", "Owner Requests"], ["announcements", "Announcements"], ["ownerEmail", "Email"]] },
    { key: "settings", label: "Settings", icon: Settings, active: settingsSectionActive,
      links: [["owners", "Owner Settings"], ...(!user.managedAdmin ? [["manageUsers", "Manage Users"]] as [TabKey, string][] : []), ["toolSettings", "Edit Toolbox"], ["settings", "App Settings"]] },
    { key: "statementArchive", label: "Archive", icon: FileArchive, active: tab === "saved" || tab === "statementArchive" || tab === "archive" || tab === "monthlyTaxArchive",
      links: [["statementArchive", "Statements"], ["monthlyTaxArchive", "Taxes"], ["archive", "Properties"]] },
    { key: "legacyStatements", label: "Old Version Archive", icon: FileArchive,
      active: tab === "legacyStatements" || tab === "taxHistory" || tab === "legacySummary",
      links: [["legacyStatements", "Statements"], ["taxHistory", "Taxes"], ["legacySummary", "Summary"]] }
  ] : [
    { key: "reports", label: "Accounting", icon: BarChart3, active: tab === "reports" || tab === "expenses" || tab === "taxes" || tab === "taxTest",
      links: [["reports", "Statement"], ["expenses", "Expenses"], ["summary", "Summary"], ["taxes", "Taxes"]] },
    { key: "simpleReports", label: "Reports", icon: FileText, active: reportSectionActive,
      links: [["simpleReports", "GRI"], ["saved", "Saved"]] }
  ];
  return (
    <main className="app-shell admin-workspace" data-admin-layout={isAdmin ? "compact" : undefined} onKeyDown={(event) => {
      if (event.key === "Escape" && mobileNavOpen) {
        setMobileNavOpen(false);
        mobileMenuButton.current?.focus();
      }
    }}>
      {isAdmin && <div className="admin-mobile-bar">
        <button ref={mobileMenuButton} type="button" className="icon-button"
          aria-controls="admin-dashboard-menu" aria-expanded={mobileNavOpen}
          aria-label={mobileNavOpen ? "Close navigation menu" : "Open navigation menu"}
          onClick={() => setMobileNavOpen((current) => !current)}>
          {mobileNavOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
        </button>
        <strong>{tab ? adminSectionTitles[tab] : "Reminders and Updates"}</strong>
      </div>}
      {isAdmin && <div className="admin-global-actions" aria-label="Dashboard tasks and notifications">
        <PortalNotifications dashboard={{ adminId: user.id, showEran: visibleOwners.some((owner) => /^eran maron$/i.test(owner.name.trim())), onOpenRequests: () => selectDashboardPage("messenger") }} />
      </div>}
      <aside id="admin-dashboard-menu" data-mobile-open={isAdmin ? mobileNavOpen : undefined}
        className={isAdmin ? "side-nav admin-side-nav compact-dashboard-nav" : "side-nav"}>
        <div className="admin-brand-row">
        <button className="nav-brand dashboard-home" type="button" onClick={() => selectDashboardPage(null)} aria-label="Dashboard home">
          <Home size={22} />
          <span>Hi {user.managedAdmin ? user.displayName : "Ocean Vacations"}</span>
        </button>
        </div>
        <nav className="dashboard-navigation" aria-label="Dashboard">
          {navSections.map(({ key, label, icon: Icon, active, links }) => (
            <Fragment key={key}>
            {key === "legacyStatements" && <ToolBoxNav refreshKey={tab} />}
            <div className={`dashboard-nav-group${key === "settings" || key === "legacyStatements" ? " dashboard-nav-divider" : ""}`}>
              <button type="button" className={active ? "active" : ""} aria-expanded={links.length ? openNav.includes(key) : undefined} aria-current={!links.length && active ? "page" : undefined} onClick={() => {
                if (!links.length) selectDashboardPage(key);
                else setOpenNav((current) => current.includes(key) ? current.filter((section) => section !== key) : [...current, key]);
              }}>
                <Icon size={18} />
                <span>{label}</span>
                {key === "messenger" && unreadPortalRequests > 0 &&
                  <span className="messenger-unread-count" aria-label={`${unreadPortalRequests} unread owner requests`}>{unreadPortalRequests}</span>}
              </button>
              {openNav.includes(key) && (
                <div className="dashboard-nav-submenu" role="group" aria-label={label}>
                  {links.map(([link, title]) => {
                    const reportKey = link === "summary" ? "summary" : link === "annual1099" ? "1099" : link === "reports" ? "statement" : null;
                    const selected = reportKey ? tab === "reports" && reportForm.reportKey === reportKey : tab === link;
                    return (
                      <Fragment key={link}>
                      <button type="button" className={selected ? "active" : ""} aria-current={selected ? "page" : undefined}
                        onClick={() => {
                          if (reportKey) {
                            const activeOwner = reportKey !== "1099" && owners.some((owner) => owner._id === selectedOwnerId && owner.archived) ? "" : selectedOwnerId;
                            const ownerId = reportKey === "statement" && isAdmin ? activeOwner || visibleOwners[0]?._id || "" : activeOwner;
                            if (ownerId !== selectedOwnerId) setSelectedOwnerId(ownerId);
                            if (isAdmin && reportKey === "1099" && selectedOwner && !eligibleForAnnual1099(selectedOwner.name)) setSelectedOwnerId("");
                            const month = reportKey === "1099" ? "full-year"
                              : reportForm.month === "full-year" ? String(new Date().getMonth() + 1) : reportForm.month;
                            setReportForm((current) => ({ ...current, reportKey, property: "", month }));
                            if (ownerId && !(isAdmin && reportKey === "1099")) void runReport({ reportKey, month, ownerId });
                            else {
                              reportRequestId.current++;
                              setCurrentReport(null);
                              setStatementLock(null);
                              setGeneratedSelection("");
                            }
                          }
                          if (link === "statementArchive") {
                            if (tab !== "statementArchive" || archiveOwnerId !== selectedOwnerId) {
                              setStatementArchive(null);
                            }
                            setArchiveOwnerId(selectedOwnerId);
                          }
                          if (link === "closeouts" && tab !== "closeouts") setCloseoutMonthChoice("");
                          selectDashboardPage(link === "summary" || link === "annual1099" ? "reports" : link);
                        }}>
                        {title}
                      </button>
                      {isAdmin && key === "settings" && link === "owners" && <Link href="/dashboard/owner-mode" className="dashboard-nav-link"><ArrowLeftRight size={16} /> Owner Mode</Link>}
                      </Fragment>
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
                            aria-current={tab === "vendorSettings" ? "page" : undefined} onClick={() => selectDashboardPage("vendorSettings")}>
                            Vendor Settings
                          </button>
                          <button type="button" className={tab === "expenseTypeSettings" ? "active" : ""}
                            aria-current={tab === "expenseTypeSettings" ? "page" : undefined} onClick={() => selectDashboardPage("expenseTypeSettings")}>
                            Type
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
            </Fragment>
          ))}
        </nav>
        <button className="logout-button" onClick={logout}>
          <LogOut size={18} />
          <span>Sign out</span>
        </button>
      </aside>

      <div className="admin-dashboard-content">
      {isAdmin && !tab && <AdminReminders adminId={user.id}
        showEran={visibleOwners.some((owner) => /^eran maron$/i.test(owner.name.trim()))}
        onOpenRequests={() => selectDashboardPage("messenger")} />}
      {tab && <section className={tab === "reports" ? "workspace statement-workspace" : "workspace"}>
        <div className="admin-page-toolbar">
        <header className={isAdmin ? "topbar admin-section-topbar" : "topbar"} hidden={!isAdmin && statementPickerActive}>
          <div>
            {!isAdmin && <span>Owner workspace</span>}
            <h1>
              {isAdmin ? adminSectionTitles[tab] : tab === "income"
                ? "PMC Report"
                : tab === "taxes"
                  ? "Taxes"
                  : tab === "taxTest" ? "Taxes"
                  : tab === "statementArchive" ? "Archive / Statements"
                  : tab === "saved" ? "Saved reports"
                  : tab === "legacyStatements" ? "Old Version Archive / Statements"
                  : tab === "legacySummary" ? "Old Version Archive / Summary"
                  : tab === "monthlyTaxArchive" ? "Archive / Taxes"
                  : tab === "closeouts" ? "Closeouts"
                  : tab === "settings" ? "App Settings"
                  : tab === "taxHistory" ? "Old Version Archive / Taxes"
                  : tab === "simpleReports"
                    ? (isAdmin ? "Property Revenue" : "Reports")
                    : tab === "messenger" ? "Owner Requests" : tab === "announcements" ? "Announcements" : tab === "ownerEmail" ? "Email" : tab === "manageUsers" ? "Manage Users" : tab === "toolSettings" ? "Edit Toolbox" : tab === "taxSettings" ? "Tax Settings" : tab === "archive" ? "Archive / Properties" : tab === "vendorSettings" ? "Vendor Settings"
                      : tab === "expenseTypeSettings" ? "Expense Types" : selectedOwner?.name || user.displayName || "Reports"}
            </h1>
          </div>
        </header>
          <div className="topbar topbar-actions admin-section-controls">
            {tab === "closeouts" && isAdmin && (
              <label>
                Month
                <select aria-label="Closeouts month" value={String(batchMonth)} disabled={Boolean(delivery)}
                  onChange={(event) => setCloseoutMonthChoice(event.target.value)}>
                  {months.map((month, index) => <option value={index + 1} key={month}>{month}</option>)}
                </select>
              </label>
            )}
            {isAdmin && !statementPickerActive && ((!reportSectionActive && tab !== "taxes" && tab !== "taxTest") || tab === "saved") && tab !== "archive" && tab !== "statementArchive" && !["messenger", "announcements", "ownerEmail", "manageUsers", "taxSettings", "toolSettings", "vendorSettings", "expenseTypeSettings", "legacyStatements", "legacySummary", "taxHistory", "closeouts", "monthlyTaxArchive"].includes(tab) && (
              <select value={selectedOwnerId} onChange={(event) => {
                if (tab === "owners") {
                  setPropertyEditingId("");
                  setPropertyForm(emptyPropertyForm);
                }
                if (tab === "expenses") {
                  setExpenseEditingId("");
                  setExpenseFile(null);
                  setExpenseForm((current) => ({ ...emptyExpenseForm, month: current.month, year: current.year }));
                }
                setSelectedOwnerId(event.target.value);
              }}>
                {tab === "expenses"
                  ? <option value="" disabled>Choose owner</option>
                  : <option value="">All owners</option>}
                {visibleOwners.map((owner) => (
                  <option key={owner._id} value={owner._id}>
                    {owner.name.toUpperCase()}
                  </option>
                ))}
                {tab === "owners" && showArchivedSettings && <optgroup label="Archived properties">
                  {archivedOwners.map((owner) => <option key={owner._id} value={owner._id} className="annual-owner-archived">{owner.name.toUpperCase()} — ARCHIVED</option>)}
                </optgroup>}
              </select>
            )}
            {isAdmin && tab === "owners" && (() => {
              const settingsOwners = showArchivedSettings ? [...visibleOwners, ...archivedOwners] : visibleOwners;
              const index = settingsOwners.findIndex((owner) => owner._id === selectedOwnerId);
              return <div className="owner-settings-navigation">
                <button className="secondary-action small" type="button" disabled={index <= 0}
                  onClick={() => editOwner(settingsOwners[index - 1])}>Previous owner</button>
                <button className="secondary-action small" type="button" disabled={index + 1 >= settingsOwners.length}
                  onClick={() => editOwner(settingsOwners[index + 1])}>Next owner</button>
              </div>;
            })()}
            {isAdmin && tab === "owners" && <label className="annual-archive-toggle">
              <input type="checkbox" checked={showArchivedSettings} onChange={(event) => {
                setShowArchivedSettings(event.target.checked);
                if (!event.target.checked && selectedOwner?.archived) setSelectedOwnerId("");
              }} /> Show archived properties
            </label>}
          </div>
        </div>

        {(notice || error) && (
          <div className={`message${error ? " error" : ""}${tab === "reports" ? " statement-toast" : ""}`} role={error ? "alert" : "status"}>
            {error || notice}
            <button onClick={() => (error ? setError("") : setNotice(""))} aria-label="Close message">
              <X size={16} />
            </button>
          </div>
        )}

        {tab === "manageUsers" && isAdmin && <ManageStaffUsers />}
        {tab === "toolSettings" && isAdmin && <ToolBox key="settings" edit />}
        {tab === "taxes" && <TaxesPage key="taxes" />}
        {tab === "taxHistory" && isAdmin && <TaxHistory />}
        {tab === "monthlyTaxArchive" && isAdmin && <TaxHistory monthly />}
        {tab === "closeouts" && isAdmin && batchMonth > 0 && (
          <Closeouts key={`${batchYear}-${batchMonth}`} month={batchMonth} year={batchYear}
            onAchChanged={() => {
              annualBatchRequestId.current++;
              setAnnualBatch(undefined);
              setCurrentReport(null);
            }}
            onEmailAll={() => setDelivery({ year: batchYear, month: batchMonth })} emailBusy={Boolean(delivery)} />
        )}
        {(tab === "legacyStatements" || tab === "legacySummary") && isAdmin && (
          <LegacyReportArchive key={tab} kind={tab === "legacyStatements" ? "statement" : "summary"}
            owners={[...visibleOwners, ...archivedOwners]} initialOwnerId={selectedOwnerId} />
        )}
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
            <form className={`control-grid${statementPickerActive ? " admin-statement-controls" : ""}${statementActive ? " compact-statement-controls" : ""}${adminAnnual ? " annual-statement-controls" : ""}`} aria-busy={statementActive ? busy === "report" : undefined} onSubmit={generateReport}>
              {statementPickerActive && (
                <div className="statement-owner-control">
                  <label>
                    Owner
                    <select value={selectedOwnerId} onChange={(event) => chooseStatementOwner(event.target.value)}
                      className={adminAnnual && selectedOwner ? (selectedOwner.archived ? "annual-owner-archived" : "annual-owner-active") : undefined}>
                      <option value="">{summaryActive || (isAdmin && annual1099Active) ? "All owners" : "Choose Owner"}</option>
                      {adminAnnual ? <>
                        <optgroup label="Active owners">
                          {activeAnnualOwners.map((owner) => <option key={owner._id} value={owner._id} className="annual-owner-active">
                            {annualOwnerPickerLabel(owner).toUpperCase()}
                          </option>)}
                        </optgroup>
                        {showArchivedAnnual && archivedAnnualOwners.length > 0 && <optgroup label="Archived properties">
                          {archivedAnnualOwners.map((owner) => <option key={owner._id} value={owner._id} className="annual-owner-archived">
                            {annualOwnerPickerLabel(owner).toUpperCase()} — ARCHIVED
                          </option>)}
                        </optgroup>}
                      </> : reportOwners.map((owner) => <option key={owner._id} value={owner._id}>{owner.name.toUpperCase()}</option>)}
                    </select>
                  </label>
                  <div className="statement-owner-navigation">
                    <button type="button" className="secondary-action" aria-label="Previous Owner" title="Previous Owner" disabled={statementOwnerIndex < 1}
                      onClick={() => chooseStatementOwner(reportOwners[statementOwnerIndex - 1]._id)}>
                      <ArrowLeft size={16} /><span className="statement-navigation-label"> Previous Owner</span>
                    </button>
                    <button type="button" className="secondary-action" aria-label="Next Owner" title="Next Owner" disabled={(!adminAnnual && statementOwnerIndex < 0) || statementOwnerIndex >= reportOwners.length - 1}
                      onClick={() => chooseStatementOwner(reportOwners[statementOwnerIndex + 1]._id)}>
                      <ArrowRight size={16} /><span className="statement-navigation-label"> Next Owner</span>
                    </button>
                  </div>
                  {adminAnnual && <label className="annual-archive-toggle">
                    <input type="checkbox" checked={showArchivedAnnual} disabled={Boolean(activeAnnualBatch && !annualReports)} onChange={(event) => {
                      setShowArchivedAnnual(event.target.checked);
                      if (!event.target.checked && selectedOwner?.archived) setSelectedOwnerId("");
                    }} />
                    Show archived properties
                  </label>}
                </div>
              )}
              {!isAdmin && !statementActive && <div className="statement-report-label">
                <span>Report</span>
                <strong>{summaryActive ? "Summary/ACH" : "Annual Owner Summary"}</strong>
              </div>}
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
              ) : !adminAnnual && <label className={statementActive ? "statement-period-control statement-month-control" : undefined}>
                Month
                <select
                  value={reportRequiresFullYear ? "full-year" : reportForm.month}
                  onChange={(event) => {
                    const month = event.target.value;
                    if (statementPickerActive && (selectedOwnerId || summaryActive)) {
                      void runReport({ month });
                    } else {
                      if (statementActive) setCloseoutPeriod({ month, year: reportForm.year });
                      setReportForm((current) => ({ ...current, month }));
                    }
                  }}
                  disabled={reportRequiresFullYear}
                  title={reportRequiresFullYear ? "The Annual Owner Summary covers the full year." : undefined}
                >
                  {reportSupportsFullYear && <option value="full-year">Full year</option>}
                  {!reportRequiresFullYear && months.map((month, index) => (
                    <option key={month} value={index + 1}>
                      {month}
                    </option>
                  ))}
                </select>
                {statementActive && <div className="statement-period-arrows">
                  <button type="button" className="secondary-action" aria-label="Previous Month" title="Previous Month"
                    onClick={() => stepStatementPeriod(-1)} disabled={Number(reportForm.month) === 1 && Number(reportForm.year) === reportYearOptions[0]}><ArrowLeft size={16} /></button>
                  <button type="button" className="secondary-action" aria-label="Next Month" title="Next Month"
                    onClick={() => stepStatementPeriod(1)} disabled={Number(reportForm.month) === 12 && Number(reportForm.year) === reportYearOptions.at(-1)}><ArrowRight size={16} /></button>
                </div>}
              </label>}
              {!reportUsesDateRange && <label className={statementActive ? "statement-period-control statement-year-control" : undefined}>
                Year
                <select value={reportForm.year} onChange={(event) => {
                  const year = event.target.value;
                  if (adminAnnual) {
                    annualBatchRequestId.current++;
                    setAnnualBatch(undefined);
                    setReportForm((current) => ({ ...current, year }));
                  } else if (statementPickerActive && (selectedOwnerId || summaryActive)) void runReport({ year });
                  else {
                    if (statementActive) setCloseoutPeriod({ month: reportForm.month, year });
                    setReportForm((current) => ({ ...current, year }));
                  }
                }}>
                  {reportYearOptions.map((year) => (
                    <option key={year} value={year}>{year}</option>
                  ))}
                </select>
                {statementActive && <div className="statement-period-arrows">
                  <button type="button" className="secondary-action" aria-label="Previous Year" title="Previous Year"
                    onClick={() => stepStatementPeriod(0, -1)} disabled={Number(reportForm.year) === reportYearOptions[0]}><ArrowLeft size={16} /></button>
                  <button type="button" className="secondary-action" aria-label="Next Year" title="Next Year"
                    onClick={() => stepStatementPeriod(0, 1)} disabled={Number(reportForm.year) === reportYearOptions.at(-1)}><ArrowRight size={16} /></button>
                </div>}
              </label>}
              {adminAnnual && (
                <div className="statement-quick-actions annual-report-toolbar" role="group" aria-label="End of Year statement actions">
                  <button type="button" className="secondary-action" disabled={!currentReport || selectionChanged || !!busy} onClick={() => void export1099Review(selectedOwnerId)}><Download size={16} /> {selectedOwnerId ? "Download" : "Download All"}</button>
                  <button type="button" className="secondary-action" disabled={!currentReport || selectionChanged || !!busy} onClick={() => void export1099Review(selectedOwnerId, true)}><Printer size={16} /> {selectedOwnerId ? "Print" : "Print All"}</button>
                  <button type="button" className="secondary-action" disabled={!!busy} onClick={openAccountantEmail}><Mail size={16} /> Send to accountant</button>
                  <div ref={setAnnualUploadTarget} />
                  {selectedOwnerId && <AnnualDocuments key={`${selectedOwnerId}:${reportForm.year}`}
                    ownerId={selectedOwnerId} ownerName={selectedOwner?.name} year={Number(reportForm.year)}
                    approvalDisabled={!currentReport || selectionChanged || !!busy}
                    approve={async () => (await export1099Review(selectedOwnerId, false, false, true)) === true} />}
                </div>
              )}
              {adminAnnual && <div ref={setAnnualPaymentTarget} className="annual-payment-target" />}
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
              {!statementActive && !adminAnnual && <button
                className="primary-action"
                disabled={busy === "report" || (!reportIsAdminOnly && !selectedOwnerId && !(isAdmin && annual1099Active)) || (reportRequiresProperty && !reportForm.property)}
              >
                <BarChart3 size={18} />
                {busy === "report" ? "Generating..." : "Generate"}
              </button>}
              {statementActive && (
                <p className="helper-line statement-load-status" role="status">
                  {busy === "report" ? "Updating statement" : ""}
                </p>
              )}
              {statementActive ? (
                <>
                  <div className="statement-quick-actions statement-action-row" role="group" aria-label="Statement actions">
                    <button type="button" className="secondary-action" title="Add Expense" aria-label="Add Expense" disabled={!selectedOwnerId || busy === "report"} onClick={() => openExpenseDialog()}><CircleDollarSign size={16} /><span className="statement-action-label"> Expense</span></button>
                    <button type="button" className="secondary-action" title="Add Reservation" aria-label="Add Reservation" disabled={!currentReport || selectionChanged || busy === "report" || Boolean(permanentShareId())} onClick={openMissingReservation}><CalendarPlus size={16} /><span className="statement-action-label"> Reservation</span></button>
                    <button type="button" className="secondary-action statement-action-divider" title="Download Statement" aria-label="Download Statement" disabled={!currentReport || selectionChanged || !!busy} onClick={downloadPdf}><Download size={16} /><span className="statement-action-label"> Download Statement</span></button>
                    <button type="button" className="secondary-action" title="Print Statement" aria-label="Print Statement" disabled={!currentReport || selectionChanged || !!busy} onClick={printPdf}><Printer size={16} /><span className="statement-action-label"> Print Statement</span></button>
                    <button type="button" className="secondary-action statement-action-divider" title="Email Individual Statement" aria-label="Email Individual Statement" disabled={!currentReport || selectionChanged || !!busy} onClick={() => isAdmin ? setDelivery({ year: Number(reportForm.year), month: Number(reportForm.month), ownerId: selectedOwnerId }) : void openEmailClient()}><Mail size={16} /><span className="statement-action-label"> Email Individual Statement</span></button>
                  <div className="statement-lock-icons" role="group" aria-label="Statement status and actions">
                    <span className="statement-unlock-slot">{statementLock?.locked && statementMatches()
                      ? <button className="icon-button" type="button" title="Unlock statement" aria-label="Unlock statement"
                          onClick={() => { setUnlockOpen(true); setEmailConfirm(false); }}><Unlock size={17} /></button>
                      : null}</span>
                    {statementLock?.locked && statementMatches()
                      ? <a className="icon-button" title="Open saved statement share link" aria-label="Open saved statement share link"
                          href={`/share/${statementLock.shareId}`} target="_blank" rel="noreferrer"><Link2 size={17} /></a>
                      : <button className="icon-button" type="button" disabled aria-label="Statement share link unavailable" title="Email and lock this statement to create its saved share link"><Link2 size={17} /></button>}
                  </div>
                  </div>
                </>
              ) : (
              !adminAnnual &&
              <div className="statement-quick-actions">
                {isAdmin && !summaryActive && (
                  <button type="button" className="secondary-action" disabled={!selectedOwnerId} onClick={() => openExpenseDialog()}>
                    <Plus size={16} /> {statementActive ? "Add Expense" : "Add expense"}
                  </button>
                )}
                {currentReport && (
                  <div className="statement-report-actions" inert={busy === "report" || selectionChanged}>
                    {reportForm.reportKey === "statement" && !permanentShareId() && (
                      <button className="secondary-action" type="button" onClick={openMissingReservation}>
                        <Plus size={18} />
                        Add Reservation
                      </button>
                    )}
                    {!statementActive && !summaryActive && !permanentShareId() && (
                      <button type="button" className="secondary-action" onClick={saveReport} disabled={busy === "save-report"}>
                        <Save size={18} />
                        {busy === "save-report" ? "Saving..." : "Save snapshot"}
                      </button>
                    )}
                    <button type="button" className={`secondary-action${statementActive ? " statement-action-divider" : ""}`} onClick={downloadPdf} disabled={busy === "pdf" || busy === "save-report"}>
                      <Download size={18} />
                      {busy === "pdf" ? "Downloading..." : statementActive ? "Download Statement" : "Download PDF"}
                    </button>
                    <button type="button" className="secondary-action" onClick={printPdf} disabled={busy === "print" || busy === "save-report"}>
                      <Printer size={18} />
                      {busy === "print" ? "Opening..." : statementActive ? "Print Statement" : "Print PDF"}
                    </button>
                    {!summaryActive && <button type="button" className={`secondary-action${statementActive ? " statement-action-divider" : ""}`} onClick={openEmailClient} disabled={busy === "email" || busy === "save-report"}>
                      <Mail size={18} />
                      {emailButtonLabel()}
                    </button>}
                    {reportForm.reportKey === "1099" && (
                      <>
                        <p className="helper-line batch-month-note">This review uses current data. The filing PDF and Excel exports use locked statements.</p>
                        <button className="secondary-action" type="button" onClick={() => void download1099("pdf")} disabled={busy.startsWith("1099")}>
                          <Download size={18} />
                          {busy === "1099-pdf" ? "Downloading..." : "Locked Statements PDF"}
                        </button>
                        <button className="secondary-action" type="button" onClick={() => void download1099("xlsx")} disabled={busy.startsWith("1099")}>
                          <Download size={18} />
                          {busy === "1099-xlsx" ? "Downloading..." : "Locked Statements Excel"}
                        </button>
                      </>
                    )}

                  </div>
                )}
              </div>
              )}
            {adminAnnual && (
              <>
                <AnnualSourceUploads key={reportForm.year} year={reportForm.year} ownerId={selectedOwnerId} account={user.id} uploadTarget={annualUploadTarget} paymentTarget={annualPaymentTarget} totalsTarget={annualTotalsTarget}
                  owners={annualAchOwners} includeArchived={showArchivedAnnual}
                  reviews={activeAnnualBatch?.reports}
                  processing={Boolean(activeAnnualBatch && !activeAnnualBatch.reports)}
                  processed={Boolean(activeAnnualBatch?.reports)}
                  progress={activeAnnualBatch && <TaxProgressBar completed={activeAnnualBatch.completed}
                    total={activeAnnualBatch.total} completedText="Done!"
                    label={activeAnnualBatch.reports ? "Annual owner reports generated" : "Generating annual owner reports"} />}
                  onProcess={() => void processAnnualOwners()} />
              </>
            )}
            </form>

            {isAdmin && summaryActive && !selectionChanged && currentReport?.achReview && (currentReport.achReview.lines.length > 0 || !!currentReport.achReview.history?.length) && (
              <AchConfirmation key={generatedSelection} review={currentReport.achReview} refresh={async () => {
                annualBatchRequestId.current++;
                setAnnualBatch(undefined);
                return runReport({ preservePosition: true });
              }} onSave={async (processed, selected, effective) => {
                const { year, month, ownerId } = currentReport.achReview!;
                const result = await api<{ report: ReportResponse }>("/api/reports", {
                  method: "POST", body: JSON.stringify({ reportKey: "summary", summaryView: "ach",
                    year, month, ownerId, recordAch: { processed, selected, effective } })
                });
                if (!result.report.achReview) throw new Error("Reload the report to verify payment status.");
                setCurrentReport(old => old === currentReport ? result.report : old);
                annualBatchRequestId.current++;
                setAnnualBatch(undefined);
              }} />
            )}
            {currentReport && (
              <section className="report-stage" inert={busy === "report" || selectionChanged}>
                {unlockOpen && statementMatches() && statementLock?.locked && (
                  <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Unlock statement">
                    <form className="editor-panel statement-action-dialog" onSubmit={(event) => void unlockStatement(event)}>
                      <h2>Unlock this statement?</h2>
                      <div className="message error" role="alert">
                        <span>This statement was already sent to the owner. The sent link stays as it is. Unlocking lets you edit and recalculate, then email the updated statement to lock it again. The earlier totals stay in the audit.</span>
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
                <div className="statement-row-status" role="status">{statementRowStatus}</div>
                {isAdmin && statementActive && !selectionChanged && selectedOwnerId && currentReport.cleaningSplit &&
                  <EranCleaningPaymentControl ownerId={selectedOwnerId} split={currentReport.cleaningSplit}
                    key={`${selectedOwnerId}:${reportForm.year}:${reportForm.month}:${currentReport.cleaningSplit.confirmedAt ?? ""}`}
                    locked={!!statementLock?.locked} onSaved={() => {
                      annualBatchRequestId.current++;
                      setAnnualBatch(undefined);
                      return runReport({ preservePosition: true });
                    }} />}
                <div className="statement-preview-frame">
                  {adminAnnual && taxIdError && <p role="alert">{taxIdError}</p>}
                  <div ref={reportPreviewRef} className={isAdmin && (statementActive || annual1099Active) ? "report-preview statement-report-preview" : "report-preview"}
                    data-statement-locked={statementLock?.locked && statementMatches() ? "true" : undefined} dangerouslySetInnerHTML={statementHtml} />
                </div>
              </section>
            )}
            {adminAnnual && <div ref={setAnnualTotalsTarget} />}
          </section>
        )}

        {tab === "income" && isAdmin && <AdminIncome />}
        {isAdmin && (tab === "messenger" || tab === "announcements" || tab === "ownerEmail") &&
          <OwnerMessenger key={tab} view={tab === "messenger" ? "requests" : tab === "announcements" ? "announcements" : "email"}
            owners={visibleOwners} onUnreadChange={setUnreadPortalRequests} />}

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
              <div className="owner-top-save"><button type="submit" className="primary-action" disabled={busy === "owner"}>{creatingOwner ? "Create Owner" : "Save Owner"}</button></div>
              <div className="form-grid">
                <label>
                  Name
                  <input value={ownerForm.name} onChange={(event) => setOwnerForm({ ...ownerForm, name: event.target.value })} required />
                </label>
                <label>
                  Portal greeting name
                  <input value={ownerForm.portalGreetingName} maxLength={80} placeholder="e.g. Chris"
                    onChange={(event) => setOwnerForm({ ...ownerForm, portalGreetingName: event.target.value })} />
                </label>
                <label>
                  Owner mailing address
                  <textarea value={ownerForm.mailingAddress} maxLength={500} rows={3}
                    onChange={(event) => setOwnerForm({ ...ownerForm, mailingAddress: event.target.value })} />
                </label>
                {owners.find((owner) => owner._id === ownerEditingId)?.phone && <label>
                  Phone Number
                  <input readOnly value={owners.find((owner) => owner._id === ownerEditingId)?.phone || ""} />
                </label>}
                <label>
                  Email
                  <input value={ownerForm.email} onChange={(event) => setOwnerForm({ ...ownerForm, email: event.target.value })} type="email" />
                </label>
                <fieldset className="owner-visibility-settings">
                  <legend>Owner Report Visibility</legend>
                </fieldset>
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
                {projectionProperties.length > 1 ? projectionProperties.map((property) => <label key={property}>
                  Projected Revenue ($) · {property}
                  <input type="number" min="0" step="0.01" value={ownerForm.propertyRevenueProjections[property] ?? ""}
                    onChange={(event) => setOwnerForm({ ...ownerForm, propertyRevenueProjections: {
                      ...ownerForm.propertyRevenueProjections, [property]: event.target.value
                    } })} />
                </label>) : <label>
                  Projected Revenue ($)
                  <input type="number" min="0" step="0.01" value={ownerForm.projectedRevenue}
                    onChange={(event) => setOwnerForm({ ...ownerForm, projectedRevenue: event.target.value })} />
                </label>}
                <label>
                  Split owner percent
                  <input value={ownerForm.splitOwnerPercent} onChange={(event) => setOwnerForm({ ...ownerForm, splitOwnerPercent: event.target.value })} inputMode="decimal" />
                </label>
                <label>
                  Owner stay cleaning fee
                  <input value={ownerForm.cleaningFee} onChange={(event) => setOwnerForm({ ...ownerForm, cleaningFee: event.target.value })} inputMode="decimal" />
                </label>
                {projectionProperties.length > 1 && projectionProperties.map((property) => <label key={property}>
                  Owner stay cleaning fee ($) · {property}
                  <input type="number" min="0" step="0.01" value={ownerForm.propertyOwnerStayCleaningFees[property] ?? ""}
                    onChange={(event) => setOwnerForm({ ...ownerForm, propertyOwnerStayCleaningFees: {
                      ...ownerForm.propertyOwnerStayCleaningFees, [property]: event.target.value
                    } })} />
                </label>)}
              </div>
              <label>
                Guesty report URL
                <input value={ownerForm.guestyReportUrl} onChange={(event) => setOwnerForm({ ...ownerForm, guestyReportUrl: event.target.value })} />
              </label>
              <label>
                Guesty all-properties URL
                <input value={ownerForm.guestyAllPropertiesUrl} onChange={(event) => setOwnerForm({ ...ownerForm, guestyAllPropertiesUrl: event.target.value })} />
              </label>
              <fieldset className="form-grid">
                <legend>Owner W-9 information</legend>
                <label>Legal name
                  <input maxLength={160} value={ownerForm.w9LegalName} onChange={(event) => setOwnerForm({ ...ownerForm, w9LegalName: event.target.value })} />
                </label>
                <label>DBA or company name
                  <input maxLength={160} value={ownerForm.w9BusinessName} onChange={(event) => setOwnerForm({ ...ownerForm, w9BusinessName: event.target.value })} />
                </label>
                <label>Tax ID type
                  <select value={ownerForm.w9TinType} onChange={(event) => setOwnerForm({ ...ownerForm, w9TinType: event.target.value })}>
                    <option value="">Choose type</option><option value="EIN">EIN</option><option value="SSN">SSN</option>
                  </select>
                </label>
                <label>New EIN or SSN
                  <input type="password" autoComplete="off" inputMode="numeric" maxLength={11}
                    value={ownerForm.w9Tin} onChange={(event) => setOwnerForm({ ...ownerForm, w9Tin: event.target.value })} />
                  {selectedOwner?.w9TinLast4 && !creatingOwner && <small>{selectedOwner.w9TinType} ending in {selectedOwner.w9TinLast4} saved. Leave blank to keep it.</small>}
                </label>
                {!creatingOwner && <div className="inline-actions">
                  <button type="button" className="secondary-action" disabled={!!busy} onClick={() => void saveOwnerW9()}>
                    {busy === "owner-w9" ? "Saving W-9…" : "Save W-9"}
                  </button>
                  {selectedOwner?.w9TinLast4 && <button type="button" className="secondary-action"
                    onClick={() => {
                      if (taxIdDisplay?.ownerId === ownerEditingId) setTaxIdDisplay(null);
                      else void readTaxId(ownerEditingId).then(setTaxIdDisplay).catch((error: unknown) => setTaxIdError(error instanceof Error ? error.message : "The owner tax ID could not be loaded."));
                    }}>{taxIdDisplay?.ownerId === ownerEditingId ? "Hide tax ID" : "Show saved tax ID"}</button>}
                  {taxIdDisplay?.ownerId === ownerEditingId && <span>{taxIdDisplay.type} {taxIdDisplay.value}</span>}
                </div>}
                {ownerSaveStatus?.id === ownerEditingId && ownerSaveStatus.text.includes("W-9") && <p role={ownerSaveStatus.error ? "alert" : "status"}>{ownerSaveStatus.text}</p>}
                {taxIdError && <p role="alert">{taxIdError}</p>}
              </fieldset>
              <label>
                Properties
                <textarea value={ownerForm.properties} onChange={(event) => setOwnerForm({ ...ownerForm, properties: event.target.value })} />
              </label>
              {ownerEditingId && <OwnerPasswordCopy key={ownerEditingId} ownerId={ownerEditingId} />}
              <div className="owner-password-reset">
                <label>
                  New portal password
                  <input
                    value={ownerForm.portalPassword}
                    onChange={(event) => {
                      setOwnerForm({ ...ownerForm, portalPassword: event.target.value });
                    }}
                    type={showNewPortalPassword && ownerForm.portalPassword ? "text" : "password"}
                    autoComplete="new-password" minLength={10}
                    placeholder={ownerEditingId ? "Leave blank to keep current" : "Optional owner login"}
                  />
                </label>
                <button type="button" className="secondary-action small"
                  disabled={!ownerForm.portalPassword} aria-pressed={showNewPortalPassword && !!ownerForm.portalPassword}
                  onClick={() => setShowNewPortalPassword((visible) => !visible)}>
                  {showNewPortalPassword && ownerForm.portalPassword ? "Hide new password" : "Show new password"}
                </button>
              </div>
              <div className="fee-editor">
                <div className="panel-heading small">
                  <CircleDollarSign size={18} />
                  <h3>Fees and recurring charges</h3>
                </div>
                <label>First management month
                  <input type="month" value={ownerForm.managementStartMonth}
                    onChange={(event) => setOwnerForm({ ...ownerForm, managementStartMonth: event.target.value })} />
                </label>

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
                    <strong>Seasonal and date range charges</strong>
                    <button className="secondary-action small" type="button" onClick={() => addArrayRow("dateRangeRecurringCharges", { startDate: "", endDate: "", label: "", amount: 0, schedule: "annual" })}>
                      <Plus size={16} />
                      Add
                    </button>
                  </div>
                  {isMike20427(ownerForm.name) && parseFormArray<import("@/lib/types").DateRangeCharge>(ownerForm.dateRangeRecurringCharges).some(isMikePestRange) && (
                    <p>When the monthly $45 pest charge applies, statements skip the overlapping July–November 2026 rule and reduce any matching duplicate-charge credit by $45.</p>
                  )}
                  {parseFormArray<{ startDate?: string; endDate?: string; label?: string; amount?: number | string; schedule?: "monthly" | "annual" }>(ownerForm.dateRangeRecurringCharges).map((charge, index) => (
                    <div className="charge-row" key={`range-${index}`}>
                      <details>
                        <summary>{charge.startDate && charge.endDate
                          ? charge.schedule === "annual"
                            ? `${months[Number(charge.startDate.slice(5, 7)) - 1]} to ${months[Number(charge.endDate.slice(5, 7)) - 1]} each year`
                            : `${charge.startDate} to ${charge.endDate}`
                          : "Choose dates"}</summary>
                        <fieldset>
                          <legend>Charge date range</legend>
                          {charge.schedule === "annual" ? (
                            <>
                              {(["startDate", "endDate"] as const).map((field) => (
                                <label key={field}>{field === "startDate" ? "First month" : "Last month"}
                                  <select required value={charge[field]?.slice(5, 7) || ""}
                                    onChange={(event) => updateArrayField("dateRangeRecurringCharges", index, field,
                                      event.target.value ? `2000-${event.target.value}-01` : "")}>
                                    <option value="">Choose month</option>
                                    {months.map((month, monthIndex) => (
                                      <option key={month} value={String(monthIndex + 1).padStart(2, "0")}>{month}</option>
                                    ))}
                                  </select>
                                </label>
                              ))}
                            </>
                          ) : (
                            <>
                              <label>Start date
                                <input type="date" required value={charge.startDate || ""} onChange={(event) => updateArrayField("dateRangeRecurringCharges", index, "startDate", event.target.value)} />
                              </label>
                              <label>End date
                                <input type="date" required min={charge.startDate || undefined} value={charge.endDate || ""} onChange={(event) => updateArrayField("dateRangeRecurringCharges", index, "endDate", event.target.value)} />
                              </label>
                            </>
                          )}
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
            {!creatingOwner && selectedOwner && (
              <details key={selectedOwnerId} className="editor-panel" onToggle={(event) => {
                if (event.currentTarget.open && taxProperties.length === 1 && !sameProperty(propertyForm.name, taxProperties[0].name)) {
                  loadPropertySettings(taxProperties[0].name);
                }
              }}>
                <summary>{selectedOwner.type === "payout" ? "Property Address / Tax Settings" : "Property Address"}</summary>
              <form className="editor-panel compact" onSubmit={saveProperty}>
                {taxProperties.length > 1 ? (
                  <label>
                    Property
                    <select value={taxProperties.find((property) => sameProperty(property.name, propertyForm.name))?.name || ""} onChange={(event) => loadPropertySettings(event.target.value)}>
                      <option value="" disabled>Choose an assigned property</option>
                      {taxProperties.map((property) => <option key={property.name} value={property.name}>{property.name}</option>)}
                    </select>
                  </label>
                ) : taxProperties.length === 1 ? <h2>{taxProperties[0].name}</h2> : <p>No properties are assigned to this owner.</p>}
                {taxProperties.some((property) => sameProperty(property.name, propertyForm.name)) && <>
                <div className="tax-location-fields">
                  {([["street", "Street address"], ["street2", "Address line 2"], ["city", "City"], ["state", "State"], ["postalCode", "ZIP"]] as const).map(([key, label]) => <label key={key}>{label}<input value={propertyForm[key]} maxLength={key === "state" ? 2 : key === "postalCode" ? 10 : 200} onChange={event => setPropertyForm({ ...propertyForm, [key]: key === "state" ? event.target.value.toUpperCase() : event.target.value })} /></label>)}
                  <label>Unit type<select value={propertyForm.unitType} onChange={event => setPropertyForm({ ...propertyForm, unitType: event.target.value })}><option value="">None</option><option value="UNIT">Unit</option><option value="APT">Apartment</option><option value="STE">Suite</option></select></label>
                  <label>Unit number<input value={propertyForm.unit} maxLength={40} onChange={event => setPropertyForm({ ...propertyForm, unit: event.target.value })} /></label>
                  {selectedOwner.type === "payout" && <label>Municipality / county code<select value={propertyForm.municipalityCode} onChange={event => setPropertyForm({ ...propertyForm, municipalityCode: event.target.value })}><option value="">Not confirmed</option>{scLocationCodes.map(([code, label]) => <option key={code} value={code}>{label} ({code})</option>)}</select></label>}
                </div>
                {(!propertyForm.street || !propertyForm.city || !propertyForm.state || !propertyForm.postalCode) && <p role="status">Property address incomplete.</p>}
                {selectedOwner.type === "payout" && <div className="flag-row">
                  {Object.entries({ SC: "South Carolina", MB: "Myrtle Beach", NMB: "North Myrtle Beach", SSB: "Surfside Beach", HC: "Horry County", GTC: "Georgetown County" }).map(([flag, label]) => (
                    <label key={flag}>
                      <input
                        type="checkbox"
                        checked={flag === "SC" || propertyForm.taxFlags.has(flag)}
                        disabled={flag === "SC"}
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
                </div>}
                <button className="secondary-action" disabled={busy === "property"}>
                  <Save size={17} /> {selectedOwner.type === "payout" ? "Update tax settings" : "Save property address"}
                </button>
                {propertySaveStatus && sameProperty(propertySaveStatus.name, propertyForm.name) && <p role={propertySaveStatus.error ? "alert" : "status"}>{propertySaveStatus.text}</p>}
                </>}
              </form>
              </details>
            )}
          </section>
        )}

        {tab === "expenses" && isAdmin && !selectedOwnerId && (
          <p className="empty-state">Choose an owner to view expenses.</p>
        )}

        {tab === "expenses" && (!isAdmin || selectedOwnerId) && (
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

        {tab === "statementArchive" && isAdmin && (
          <section className="editor-panel statement-archive">
            <div className="statement-archive-controls">
              <label className="statement-archive-owner">
                Owner
                <select value={archiveOwnerId} onChange={(event) => {
                  setStatementArchive(null);
                  setArchiveOwnerId(event.target.value);
                }}>
                  <option value="">Choose Owner</option>
                  {[...visibleOwners, ...archivedOwners].map((owner) => (
                    <option key={owner._id} value={owner._id}>{owner.name.toUpperCase()}</option>
                  ))}
                </select>
              </label>
              <button type="button" className="secondary-action" onClick={() => setTab("saved")}>
                <FileArchive size={16} /> Saved reports
              </button>
            </div>
            <div className="saved-grid" aria-live="polite">
              {!archiveOwnerId && <p className="empty-state">Choose an owner to view their statement history.</p>}
              {archiveOwnerId && statementArchive?.ownerId !== archiveOwnerId && <p>Loading statements…</p>}
              {archiveOwnerId && statementArchive?.ownerId === archiveOwnerId && (
                <>
                  {statementArchive.error && <p role="alert">{statementArchive.error}</p>}
                  {statementArchive.entries?.length === 0 && <p>No locked statement history for this owner.</p>}
                  {statementArchive.entries?.map((entry) => (
                    <article className="saved-card" key={`${entry.year}-${entry.month}`}>
                      <div className="statement-archive-card-header">
                        <h3>{entry.periodLabel || new Date(entry.year, entry.month - 1).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</h3>
                        <span className={`status-pill ${entry.locked ? "final" : "draft"}`}>
                          {entry.locked ? <Lock size={14} /> : <Unlock size={14} />}
                          {entry.locked ? "Locked" : "Last locked copy"}
                        </span>
                      </div>
                      {entry.shareAvailable ? (
                        <div className="card-actions">
                          <a className="secondary-action" href={`/share/${entry.shareId}`} target="_blank" rel="noreferrer"><Eye size={16} /> Open share link</a>
                          <a className="secondary-action" href={`/api/reports/pdf/${entry.shareId}`} download><Download size={16} /> Download PDF</a>
                          <a className="secondary-action" href={`/print/${entry.shareId}?print=1&ownerCopy=1`} target="_blank" rel="noreferrer"><Printer size={16} /> Print statement</a>
                        </div>
                      ) : <p>The saved share link could not be found.</p>}
                    </article>
                  ))}
                </>
              )}
            </div>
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

        {(tab === "settings" || tab === "vendorSettings") && isAdmin && (
          <section className="split-view single-view">
            {tab === "settings" && <form className="editor-panel compact" onSubmit={saveSettings}>
              <div className="panel-heading">
                <Settings size={20} />
                <h2>App Settings</h2>
              </div>
              <button type="button" className="secondary-action" onClick={() => setDelivery({ year: batchYear, month: batchMonth || new Date().getMonth() + 1 })}>
                Statement email settings
              </button>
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
      </div>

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
                      const net = field.key === "grossPayout"
                        ? Math.max(0, moneyToNumber(statementEdit.originalValues.netAcc || "0") + moneyToNumber(value) - moneyToNumber(statementEdit.originalValues.grossPayout || "0"))
                        : moneyToNumber(values.netAcc || "0");
                      if (field.key === "grossPayout") values.netAcc = net.toFixed(2);
                      setStatementEdit({
                        ...statementEdit,
                        values: statementEdit.kind === "reservation" && !statementEdit.isOwnerStay &&
                          ["grossPayout", "netAcc", "cleaningFee", "vrboWebsiteFee", "checkIn"].includes(field.key)
                          ? calculatedReservationValues(net, values) : values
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

      {delivery && <StatementDelivery {...delivery} onClose={() => setDelivery(null)} />}

      {emailDraft && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <form className="email-modal" onSubmit={(event) => { event.preventDefault(); sendEmailDraft(); }}>
            <button className="modal-close" type="button" onClick={() => setEmailDraft(null)} aria-label="Close email">
              <X size={22} />
            </button>
            <div>
              <span>{emailDraft.accountant ? "Accountant" : "Email owner"}</span>
              <h2>{emailDraft.reportLink ? "Send statement" : "Send annual summaries"}</h2>
            </div>
            {emailDraft.accountant && <p>One PDF includes all eligible owners&apos; net summaries for {reportForm.year}. Both accountant and company test copies contain full SSNs and EINs. For a test, enter {testEmail}. Changes apply to this email only. Preview sends go only to the company inbox.</p>}
            {emailDraft.accountant && <details open>
              <summary>{accountantOwners.length} owners including {accountantOwners.filter(owner => owner.archived).length} inactive</summary>
              <ul style={{ maxHeight: "12rem", overflowY: "auto" }}>{accountantOwners.map(owner => <li key={owner._id}>{owner.archived && <strong>Inactive - </strong>}{owner.name} ({annualOwnerDisplayName(owner)}) - {owner.w9TinType && owner.w9TinLast4
                ? owner.w9TinType + " on file" : "Included · Tax ID pending review"}</li>)}</ul>
            </details>}
            {emailDraft.monthlyStatement && <p>The statement PDF will be attached.</p>}
            {(!emailDraft.reportLink || emailDraft.monthlyStatement) && error && <p role="alert">{error}</p>}
            <label>
              Email to
              <input value={emailDraft.to} onChange={(event) => setEmailDraft({ ...emailDraft, to: event.target.value })} type="email" readOnly={!!emailDraft.monthlyStatement} autoComplete="off" required={!emailDraft.reportLink} />
            </label>
            <label>
              Subject
              <input value={emailDraft.subject} onChange={(event) => setEmailDraft({ ...emailDraft, subject: event.target.value })} />
            </label>
            <label>
              Message
              <textarea value={emailDraft.message} onChange={(event) => setEmailDraft({ ...emailDraft, message: event.target.value })} />
            </label>
            {Boolean(emailDraft.reportLink) && <label>
              Report link
              <input value={emailDraft.reportLink} onChange={(event) => setEmailDraft({ ...emailDraft, reportLink: event.target.value })} />
            </label>}
            <div className="button-row">
              <button type="button" className="secondary-action" onClick={() => setEmailDraft(null)}>
                Close
              </button>
              <button className="primary-action" disabled={!!busy || !emailDraft.subject.trim() || !emailDraft.message.trim()}>
                <Send size={18} />
                {emailDraft.accountant ? busy ? "Sending..." : emailDraft.to.trim().toLowerCase() === testEmail ? "Send test email" : "Send to accountant" : emailDraft.reportLink && !emailDraft.monthlyStatement ? "Open Gmail" : busy ? "Creating draft…" : "Create Gmail draft"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
