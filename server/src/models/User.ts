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
    consents: {
      type: new Schema({
        termsAt: { type: Date, default: null },
        privacyAt: { type: Date, default: null },
        artistAgreementAt: { type: Date, default: null },
        adultConfirmedAt: { type: Date, default: null },
        termsVersion: { type: String, default: "", maxlength: 40 },
        privacyVersion: { type: String, default: "", maxlength: 40 },
        artistAgreementVersion: { type: String, default: "", maxlength: 40 },
      }, { _id: false, strict: true }),
      default: () => ({}),
    },
    strikes: { type: Number, min: 0, default: 0, validate: Number.isInteger },
    status: { type: String, enum: ["active", "suspended", "deleted"], default: "active" },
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
