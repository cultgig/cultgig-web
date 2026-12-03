import { model, models, Schema } from "mongoose";

const userSchema = new Schema(
  {
    clerkUserId: { type: String, required: true, unique: true, index: true },
    email: { type: String, default: "" },
    displayName: { type: String, default: "" },
    phone: { type: String, default: "" },
    city: { type: String, default: "" },
    avatarUrl: { type: String, default: "" },
    emailVerified: { type: Boolean, default: false },
    roles: { type: [String], default: ["client"] },
    activeRole: { type: String, enum: ["artist", "client"], default: "client" },
    onboardingArtist: { type: String, enum: ["not_started", "draft", "complete"], default: "not_started" },
    onboardingClient: { type: String, enum: ["not_started", "draft", "complete"], default: "not_started" },
    status: { type: String, enum: ["active", "deactivated", "suspended"], default: "active" },
  },
  { timestamps: true, strict: true },
);

export const UserModel = models.User ?? model("User", userSchema, "users");
