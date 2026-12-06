import "../lib/db";
import mongoose, { model, Schema } from "mongoose";

// `models` is not a named export under Node's ESM loader, so read it from the default export.
const { models } = mongoose;

const userSchema = new Schema(
  {
    clerkUserId: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 320 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    avatarUrl: { type: String, default: "", maxlength: 2_048 },
    city: { type: String, default: "", trim: true, maxlength: 80 },
    contactPhone: {
      type: String,
      default: "",
      trim: true,
      maxlength: 32,
      validate: {
        validator: (value: string) => !value || /^\+?[0-9][0-9 ()-]{6,24}$/.test(value),
        message: "Enter a valid contact phone number.",
      },
    },
    /** Set once the client dismisses the first-booking explainer; never cleared. */
    firstBookingGuideDismissedAt: { type: Date, default: null },
    roles: { type: [{ type: String, enum: ["artist", "client"] }], default: [] },
    activeRole: { type: String, enum: ["artist", "client"], default: null },
    onboarding: {
      type: new Schema({
        artist: {
          type: new Schema({
            step: { type: Number, min: 0, max: 30, default: 0, validate: Number.isInteger },
            completedAt: { type: Date, default: null },
          }, { _id: false, strict: true }),
          default: () => ({}),
        },
        client: {
          type: new Schema({
            step: { type: Number, min: 0, max: 30, default: 0, validate: Number.isInteger },
            completedAt: { type: Date, default: null },
          }, { _id: false, strict: true }),
          default: () => ({}),
        },
      }, { _id: false, strict: true }),
      default: () => ({}),
    },
    clientProfile: {
      type: new Schema({
        displayName: { type: String, default: "", trim: true, maxlength: 80 },
        clientType: { type: String, enum: ["individual", "company", "agency", "institution", null], default: null },
        organisationName: { type: String, default: "", trim: true, maxlength: 120 },
        city: { type: String, default: "", trim: true, maxlength: 80 },
        state: { type: String, default: "", trim: true, maxlength: 80 },
        // Strict JSON, validated against src/domain/clientOnboardingQuestions.ts before every write.
        quickAnswers: { type: Schema.Types.Mixed, default: () => ({}) },
        avatar: {
          type: new Schema({
            publicId: { type: String, default: "", maxlength: 200 },
            url: { type: String, default: "", maxlength: 2_048 },
          }, { _id: false, strict: true }),
          default: undefined,
        },
        defaultEventTypes: { type: [{ type: String, maxlength: 60 }], default: [] },
        firstEventDate: { type: String, default: "", maxlength: 10 },
        completedAt: { type: Date, default: null },
      }, { _id: false, strict: true, minimize: false }),
      default: undefined,
    },
    consents: {
      type: new Schema({
        termsAt: { type: Date, default: null },
        privacyAt: { type: Date, default: null },
        artistAgreementAt: { type: Date, default: null },
        clientAgreementAt: { type: Date, default: null },
        adultConfirmedAt: { type: Date, default: null },
        termsVersion: { type: String, default: "", maxlength: 40 },
        privacyVersion: { type: String, default: "", maxlength: 40 },
        artistAgreementVersion: { type: String, default: "", maxlength: 40 },
        clientAgreementVersion: { type: String, default: "", maxlength: 40 },
      }, { _id: false, strict: true }),
      default: () => ({}),
    },
    strikes: { type: Number, min: 0, default: 0, validate: Number.isInteger },
    status: { type: String, enum: ["active", "suspended", "deleted", "deactivated"], default: "active" },
    /** Opt-in only. Never defaults to true and is never set by anything but the person's own settings. */
    marketingEmails: { type: Boolean, default: false },
    deactivatedAt: { type: Date, default: null },
    notificationPrefs: {
      type: new Schema({
        emailCritical: { type: Boolean, default: true },
        inApp: { type: Boolean, default: true },
        eventReminderEmail: { type: Boolean, default: true },
      }, { _id: false, strict: true }),
      default: () => ({}),
    },
  },
  { timestamps: true, strict: true },
);

userSchema.index({ clerkUserId: 1 }, { unique: true });

export const UserModel = models.User ?? model("User", userSchema, "users");
