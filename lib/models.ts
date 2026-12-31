import mongoose, { Schema, models } from "mongoose";

const chargeSchema = new Schema(
  {
    label: { type: String, required: true },
    amount: { type: Number, required: true, default: 0 }
  },
  { _id: false }
);

const monthlyChargeSchema = new Schema(
  {
    month: { type: Number, required: true, min: 1, max: 12 },
    label: { type: String, required: true },
    amount: { type: Number, required: true, default: 0 }
  },
  { _id: false }
);

const specificDateChargeSchema = new Schema(
  {
    month: { type: Number, required: true, min: 1, max: 12 },
    day: { type: Number, required: true, min: 1, max: 31 },
    label: { type: String, required: true },
    amount: { type: Number, required: true, default: 0 }
  },
  { _id: false }
);

const dateRangeChargeSchema = new Schema(
  {
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    schedule: { type: String, enum: ["monthly", "annual"] },
    label: { type: String, required: true },
    amount: { type: Number, required: true, default: 0 }
  },
  { _id: false }
);

const cleaningCapSchema = new Schema(
  {
    property: { type: String, default: "" },
    maxAmount: { type: Number, required: true, default: 0 }
  },
  { _id: false }
);

const taxFlagsSchema = new Schema(
  {
    SC: { type: Boolean, default: false },
    MB: { type: Boolean, default: false },
    NMB: { type: Boolean, default: false },
    SSB: { type: Boolean, default: false },
    HC: { type: Boolean, default: false },
    GTC: { type: Boolean, default: false }
  },
  { _id: false }
);

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    username: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
    staffAccess: { type: String, enum: ["admin", "user"], default: "user" },
    staffReports: { type: [String], default: undefined },
    staffSessionVersion: { type: Number, default: 0 },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ["admin", "owner", "staff"], required: true },
    ownerId: { type: Schema.Types.ObjectId, ref: "Owner", default: null },
    displayName: { type: String, default: "" },
    resetPasswordTokenHash: { type: String, default: "" },
    resetPasswordExpiresAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now }
  },
  { versionKey: false }
);

const ownerW9SchemaFields = {
  w9LegalName: { type: String, default: "", trim: true },
  w9BusinessName: { type: String, default: "", trim: true },
  w9TinType: { type: String, enum: ["EIN", "SSN"], select: false },
  w9TinLast4: { type: String, select: false },
  w9TinEncrypted: { type: String, select: false }
};

const ownerMailingAddressField = { type: String, default: "", trim: true, maxlength: 500 };
const portalGreetingNameField = { type: String, default: "", trim: true, maxlength: 80 };

const ownerSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    archived: { type: Boolean, default: false },
    ...ownerW9SchemaFields,
    portalGreetingName: portalGreetingNameField,
    allowDetailedStatement: Boolean,
    allowDetailedAnnualStatement: Boolean,
    allowStatementGrossSummary: Boolean,
    reportVisibilityConfigured: Boolean,
    grossViewEnabled: Boolean,
    mailingAddress: ownerMailingAddressField,
    phone: { type: String, default: "", trim: true, maxlength: 40 },
    cleaningPaymentConfirmations: { type: Schema.Types.Mixed, default: () => ({}) },
    email: { type: String, default: "", trim: true },
    type: { type: String, enum: ["draft", "payout", "split"], required: true, default: "draft" },
    percent: { type: Number, default: 0 },
    managementStartMonth: { type: String },
    projectedRevenue: { type: Number, min: 0, default: 0 },
    propertyRevenueProjections: {
      type: [{ _id: false, property: { type: String, required: true }, amount: { type: Number, min: 0, required: true } }],
      default: []
    },
    salesFeePercent: { type: Number, default: 0 },
    splitOwnerPercent: { type: Number, default: 0 },
    cleaningFee: { type: Number, default: 0 },
    propertyOwnerStayCleaningFees: {
      type: [{ _id: false, property: { type: String, required: true }, amount: { type: Number, min: 0, required: true } }],
      default: []
    },
    cleaningCaps: { type: [cleaningCapSchema], default: [] },
    taxFlags: { type: taxFlagsSchema, default: () => ({}) },
    guestyReportUrl: { type: String, default: "" },
    guestyAllPropertiesUrl: { type: String, default: "" },
    properties: { type: [String], default: [] },
    legacyImport: {
      source: { type: String, default: "" },
      reservationCount: { type: Number, default: 0 },
      warning: { type: String, default: "" },
      importedAt: { type: Date, default: null }
    },
    recurringCharges: { type: [chargeSchema], default: [] },
    monthlyRecurringCharges: { type: [monthlyChargeSchema], default: [] },
    specificDateRecurringCharges: { type: [specificDateChargeSchema], default: [] },
    dateRangeRecurringCharges: { type: [dateRangeChargeSchema], default: [] },
    recurringStatementOverrides: { type: Schema.Types.Mixed }
  },
  { timestamps: true, versionKey: false }
);

const vendorSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    phone: { type: String, default: "" }
  },
  { timestamps: true, versionKey: false }
);

const expenseTypeSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true }
  },
  { timestamps: true, versionKey: false }
);

const expenseSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "Owner", required: true, index: true },
    property: { type: String, required: true, trim: true },
    type: { type: String, required: true, trim: true },
    vendor: { type: String, default: "", trim: true },
    amount: { type: Number, required: true, default: 0 },
    notes: { type: String, default: "" },
    invoiceUrl: { type: String, default: "" },
    month: { type: Number, required: true, min: 1, max: 12 },
    year: { type: Number, required: true },
    createdAt: { type: Date, default: Date.now }
  },
  { versionKey: false }
);

expenseSchema.index({ ownerId: 1, year: 1, month: 1, property: 1 });

const invoiceFileSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "Owner", required: true, index: true },
    filename: { type: String, required: true },
    contentType: { type: String, required: true },
    data: { type: Buffer, required: true },
    createdAt: { type: Date, default: Date.now }
  },
  { versionKey: false }
);

const propertySchema = new Schema(
  {
    cleaningCost: { type: Number, min: 0 },
    cleaningCostHistory: { type: [{ effectiveFrom: { type: String, required: true }, amount: { type: Number, min: 0, required: true }, _id: false }], default: [] },
    excludeFromTaxReport: { type: Boolean, default: false },
    name: { type: String, required: true, unique: true, trim: true },
    reportAddress: { type: String, default: "", trim: true },
    street: { type: String, default: "", trim: true },
    street2: { type: String, default: "", trim: true },
    unitType: { type: String, default: "", trim: true },
    unit: { type: String, default: "", trim: true },
    municipalityCode: { type: String, default: "", trim: true },
    city: { type: String, default: "", trim: true },
    state: { type: String, default: "", trim: true },
    postalCode: { type: String, default: "", trim: true },
    managedFrom: { type: String, default: "", trim: true },
    managedTo: { type: String, default: "", trim: true },
    jurisdictionId: { type: String, default: "", trim: true },
    municipality: { type: String, default: "", trim: true },
    taxFlags: { type: taxFlagsSchema, default: () => ({}) }
  },
  { timestamps: true, versionKey: false }
);

const savedReportSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "Owner", default: null, index: true },
    reportKey: { type: String, required: true },
    reportTitle: { type: String, required: true },
    periodLabel: { type: String, default: "" },
    htmlSnapshot: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
    shareId: { type: String, required: true, unique: true, index: true }
  },
  { versionKey: false }
);

const guestyCacheSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "Owner", required: true, index: true },
    cacheKey: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false }
);

guestyCacheSchema.index({ ownerId: 1, cacheKey: 1 }, { unique: true });
guestyCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const reservationOverrideSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "Owner", required: true, index: true },
    reservationId: { type: String, required: true },
    values: { type: Schema.Types.Mixed, default: {} },
    manual: { type: Boolean, default: false },
    deleted: { type: Boolean, default: false }
  },
  { timestamps: true, versionKey: false }
);

reservationOverrideSchema.index({ ownerId: 1, reservationId: 1 }, { unique: true });

const reservationSeenSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "Owner", required: true, index: true },
    reservationId: { type: String, required: true },
    year: { type: Number, required: true, index: true },
    firstSeenAt: { type: Date, required: true, default: Date.now },
    baseline: { type: Boolean, default: false }
  },
  { versionKey: false }
);

reservationSeenSchema.index({ ownerId: 1, reservationId: 1 }, { unique: true });

const settingSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: Schema.Types.Mixed, required: true }
  },
  { timestamps: true, versionKey: false }
);

const statementLineSchema = new Schema(
  {
    label: { type: String, required: true },
    amount: { type: Number, required: true },
    property: { type: String, default: "" }
  },
  { _id: false }
);

const statementExpenseLineSchema = new Schema(
  {
    property: { type: String, default: "" },
    type: { type: String, default: "" },
    amount: { type: Number, required: true },
    notes: { type: String, default: "" },
    vendor: { type: String, default: "" },
    invoiceUrl: { type: String }
  },
  { _id: false }
);

const statementTotalsSchema = new Schema(
  {
    netAccommodation: { type: Number, default: 0 },
    pmc: { type: Number, default: 0 },
    expenses: { type: Number, default: 0 },
    recurringCharges: { type: Number, default: 0 },
    grossPayout: Number,
    cleaning: Number,
    taxes: Number,
    websiteVrboFee: Number,
    ownerStay: Number,
    bookedNights: Number,
    ownerPayout: { type: Number, default: 0 }
  },
  { _id: false }
);

const propertyFiguresField = { type: [new Schema({
  property: String, grossPayout: Number, cleaning: Number, websiteVrboFee: Number,
  netAccommodation: Number, pmc: Number, expenses: Number, draftDue: Number
}, { _id: false })], default: undefined };

const lockedStatementSchema = new Schema(
  {
    reservationLines: { type: [Schema.Types.Mixed], default: undefined },
    propertyFigures: propertyFiguresField,
    ownerId: { type: Schema.Types.ObjectId, ref: "Owner", required: true, index: true },
    year: { type: Number, required: true },
    month: { type: Number, required: true },
    shareId: { type: String, required: true, unique: true },
    periodLabel: { type: String, default: "" },
    htmlSnapshot: { type: String, required: true },
    recurring: { type: [statementLineSchema], default: [] },
    expenses: { type: [statementExpenseLineSchema], default: [] },
    totals: { type: statementTotalsSchema, required: true },
    depositRecorded: { type: Boolean, default: true },
    locked: { type: Boolean, default: true },
    lockedAt: { type: Date, default: Date.now },
    lockedBy: { type: String, default: "" },
    backfilled: { type: Boolean, default: false },
    sourceKind: { type: String, default: "" },
    sourceRef: { type: String, default: "" },
    unlockedAt: { type: Date, default: null },
    unlockedBy: { type: String, default: "" }
  },
  { versionKey: false }
);

lockedStatementSchema.index({ ownerId: 1, year: 1, month: 1 }, { unique: true });

const statementAuditSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "Owner", required: true, index: true },
    year: { type: Number, required: true },
    month: { type: Number, required: true },
    shareId: { type: String, required: true },
    action: { type: String, required: true },
    who: { type: String, required: true },
    when: { type: Date, required: true },
    before: { type: Schema.Types.Mixed, required: true },
    after: { type: Schema.Types.Mixed, required: true }
  },
  { versionKey: false }
);

export const User: any = models.User || mongoose.model("User", userSchema);
export const Owner: any = models.Owner || mongoose.model("Owner", ownerSchema);
if (process.env.NODE_ENV === "development" && !Owner.schema.path("cleaningPaymentConfirmations")) {
  Owner.schema.add({ cleaningPaymentConfirmations: ownerSchema.obj.cleaningPaymentConfirmations });
}
if (process.env.NODE_ENV === "development" && !Owner.schema.path("mailingAddress")) {
  Owner.schema.add({ mailingAddress: ownerMailingAddressField });
}
if (process.env.NODE_ENV === "development" && !Owner.schema.path("portalGreetingName")) {
  Owner.schema.add({ portalGreetingName: portalGreetingNameField });
}
if (process.env.NODE_ENV === "development" && !Owner.schema.path("w9LegalName")) {
  Owner.schema.add(ownerW9SchemaFields);
}
if (process.env.NODE_ENV === "development" && !Owner.schema.path("projectedRevenue")) {
  Owner.schema.add({ projectedRevenue: { type: Number, min: 0, default: 0 } });
}
if (process.env.NODE_ENV === "development" && !Owner.schema.path("propertyRevenueProjections")) {
  Owner.schema.add({ propertyRevenueProjections: ownerSchema.obj.propertyRevenueProjections });
}
if (process.env.NODE_ENV === "development" && !Owner.schema.path("propertyOwnerStayCleaningFees")) {
  Owner.schema.add({ propertyOwnerStayCleaningFees: ownerSchema.obj.propertyOwnerStayCleaningFees });
}
export const Vendor: any = models.Vendor || mongoose.model("Vendor", vendorSchema);
export const ExpenseType: any = models.ExpenseType || mongoose.model("ExpenseType", expenseTypeSchema);
export const Expense: any = models.Expense || mongoose.model("Expense", expenseSchema);
export const InvoiceFile: any = models.InvoiceFile || mongoose.model("InvoiceFile", invoiceFileSchema);
export const Property: any = models.Property || mongoose.model("Property", propertySchema);
export const SavedReport: any = models.SavedReport || mongoose.model("SavedReport", savedReportSchema);
export const GuestyCache: any = models.GuestyCache || mongoose.model("GuestyCache", guestyCacheSchema);
export const ReservationOverride: any = models.ReservationOverride || mongoose.model("ReservationOverride", reservationOverrideSchema);
export const ReservationSeen: any = models.ReservationSeen || mongoose.model("ReservationSeen", reservationSeenSchema);
export const Setting: any = models.Setting || mongoose.model("Setting", settingSchema);
const statementSnapshotSchema = new Schema(
  {
    reservationLines: { type: [Schema.Types.Mixed], default: undefined },
    propertyFigures: propertyFiguresField,
    ownerId: { type: Schema.Types.ObjectId, ref: "Owner", required: true, index: true },
    year: { type: Number, required: true },
    month: { type: Number, required: true },
    shareId: { type: String, required: true, unique: true },
    periodLabel: { type: String, default: "" },
    htmlSnapshot: { type: String, required: true },
    recurring: { type: [statementLineSchema], default: [] },
    expenses: { type: [statementExpenseLineSchema], default: [] },
    totals: { type: statementTotalsSchema, required: true },
    depositRecorded: { type: Boolean, default: true },
    lockedAt: { type: Date, default: Date.now },
    lockedBy: { type: String, default: "" },
    archivedAt: { type: Date, default: Date.now }
  },
  { versionKey: false }
);

statementSnapshotSchema.index({ ownerId: 1, year: 1, month: 1 });

const taxJurisdictionSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, trim: true },
    formKind: { type: String, enum: ["georgetown", "surfside"], required: true },
    accountNumber: { type: String, default: "" },
    federalId: { type: String, default: "" },
    businessName: { type: String, default: "" },
    ownerName: { type: String, default: "" },
    street: { type: String, default: "" },
    city: { type: String, default: "" },
    state: { type: String, default: "" },
    postalCode: { type: String, default: "" },
    email: { type: String, default: "" },
    accommodationRate: { type: Number, default: 0 },
    hospitalityRate: { type: Number, default: 0 },
    discountRate: { type: Number, default: 0 },
    penaltyRatePerMonth: { type: Number, default: 0.05 },
    signatureName: { type: String, default: "" },
    position: { type: String, default: "" },
    phone: { type: String, default: "" },
    template: { type: Buffer, default: null },
    templateFilename: { type: String, default: "" }
  },
  { timestamps: true, versionKey: false }
);

export const LockedStatement: any = models.LockedStatement || mongoose.model("LockedStatement", lockedStatementSchema);
export const StatementAudit: any = models.StatementAudit || mongoose.model("StatementAudit", statementAuditSchema);
export const StatementSnapshot: any = models.StatementSnapshot || mongoose.model("StatementSnapshot", statementSnapshotSchema);
export const TaxJurisdiction: any = models.TaxJurisdiction || mongoose.model("TaxJurisdiction", taxJurisdictionSchema);
