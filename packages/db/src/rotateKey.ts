import type { PrismaClient } from '@prisma/client';
import { decrypt, decryptAny, encrypt } from '@cs/core';

export interface RotationResult { webhookSecrets: number; aiKeys: number; mfaSecrets: number; alreadyCurrent: number; failed: { table: string; id: string }[] }

/**
 * Re-encrypts every stored secret under `newKey`. Safe to re-run: values already under the new key are left alone, and with
 * dryRun nothing is written. Anything that no key can decrypt is reported (never silently dropped or overwritten).
 *
 * Procedure: set ENCRYPTION_KEY=<new>, ENCRYPTION_KEY_PREVIOUS=<old>, restart (the app can read both), run this,
 * then remove ENCRYPTION_KEY_PREVIOUS.
 */
export async function rotateEncryption(prisma: PrismaClient, newKey: string, oldKeys: string[], o: { dryRun: boolean }): Promise<RotationResult> {
  const r: RotationResult = { webhookSecrets: 0, aiKeys: 0, mfaSecrets: 0, alreadyCurrent: 0, failed: [] };
  const rotate = async (table: string, id: string, blob: string | null, write: (v: string) => Promise<unknown>, counter: 'webhookSecrets' | 'aiKeys' | 'mfaSecrets') => {
    if (!blob) return;
    try { decrypt(blob, newKey); r.alreadyCurrent++; return; } catch { /* not under the new key yet */ }
    try {
      const plain = decryptAny(blob, oldKeys);
      if (!o.dryRun) await write(encrypt(plain, newKey));
      r[counter]++;
    } catch { r.failed.push({ table, id }); }
  };
  for (const w of await prisma.webhook.findMany({ select: { id: true, secretEnc: true } }))
    await rotate('Webhook', w.id, w.secretEnc, (v) => prisma.webhook.update({ where: { id: w.id }, data: { secretEnc: v } }), 'webhookSecrets');
  for (const a of await prisma.aiConfig.findMany({ select: { id: true, apiKeyEnc: true } }))
    await rotate('AiConfig', a.id, a.apiKeyEnc, (v) => prisma.aiConfig.update({ where: { id: a.id }, data: { apiKeyEnc: v } }), 'aiKeys');
  for (const u of await prisma.user.findMany({ where: { mfaSecretEnc: { not: null } }, select: { id: true, mfaSecretEnc: true } }))
    await rotate('User', u.id, u.mfaSecretEnc, (v) => prisma.user.update({ where: { id: u.id }, data: { mfaSecretEnc: v } }), 'mfaSecrets');
  return r;
}
