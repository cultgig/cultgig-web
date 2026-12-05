import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "../config/env";
import { DomainError } from "./errors";

export interface SealedValue {
  ciphertext: string;
  iv: string;
  authTag: string;
}

function dataKey(): Buffer {
  const value = env.PAYOUT_DATA_KEY;
  if (!value) throw new DomainError("not_configured", "Payout details can't be saved or read yet. Please try again later.");
  const key = Buffer.from(value, value.length === 64 ? "hex" : "base64");
  if (key.length !== 32) throw new DomainError("not_configured", "The payout key is not set up correctly.");
  return key;
}

/** AES-256-GCM. `owner` is bound in, so a record copied onto another user will not open. */
export function seal(plaintext: string, owner: string): SealedValue {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dataKey(), iv);
  cipher.setAAD(Buffer.from(owner));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

export function unseal(sealed: SealedValue, owner: string): string {
  const decipher = createDecipheriv("aes-256-gcm", dataKey(), Buffer.from(sealed.iv, "base64"), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(owner));
  decipher.setAuthTag(Buffer.from(sealed.authTag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext, "base64")), decipher.final()]).toString("utf8");
}
