import type { NextFunction, Request, Response } from 'express';
import { bumpUsage, getUsageToday, recordConversion } from './auth.js';
import { getDb } from './db.js';
import { PRO_TOOL_SLUGS } from './membership.js';

const MB = 1024 * 1024;
const FORM_OVERHEAD = 8 * MB; // multipart framing + text fields (annotations, signatures…)

export const membershipEnforced = () => process.env.ENFORCE_MEMBERSHIP !== '0';

export interface QuotaFailure {
  status: number;
  code: 'limit_daily' | 'limit_file_size' | 'limit_files' | 'pro_tool';
  detail: string;
}

function maxBytes(req: Request, globalMaxMb: number): number {
  return Math.min(req.pdfgo!.policy.maxFileMb, globalMaxMb) * MB;
}

/** Cheap checks before multer starts writing uploads to disk. */
export function quotaPrecheck(globalMaxMb: number) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!membershipEnforced() || !req.pdfgo) return next();
      const { policy, usageKey, tier } = req.pdfgo;

      if (policy.dailyLimit != null) {
        const used = await getUsageToday(await getDb(), usageKey);
        if (used >= policy.dailyLimit) {
          const detail =
            tier === 'guest'
              ? `Daily limit reached (${policy.dailyLimit} conversions). Create a free account for more, or upgrade to Premium for unlimited use.`
              : `Daily limit reached (${policy.dailyLimit} conversions). Upgrade to Premium for unlimited use.`;
          res.status(429).json({ detail, code: 'limit_daily' satisfies QuotaFailure['code'] });
          return;
        }
      }

      const len = Number(req.get('content-length') || 0);
      const cap = maxBytes(req, globalMaxMb) * policy.maxFiles + FORM_OVERHEAD;
      if (len > cap) {
        res.status(413).json({
          detail: `Upload is larger than your plan allows (${policy.maxFileMb} MB per file, ${policy.maxFiles} per job).`,
          code: 'limit_file_size' satisfies QuotaFailure['code'],
        });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Exact per-request checks once the files are known. Returns a failure to send, or null. */
export function checkUploads(
  req: Request,
  files: Array<{ originalname?: string; size: number }>,
  slug: string,
  globalMaxMb: number
): QuotaFailure | null {
  if (!membershipEnforced() || !req.pdfgo) return null;
  const { policy, tier } = req.pdfgo;

  if (PRO_TOOL_SLUGS.has(slug) && !policy.allowProTools) {
    return {
      status: 402,
      code: 'pro_tool',
      detail: 'This tool is part of the Premium plan. Upgrade to use OCR, PDF/A and image extraction.',
    };
  }
  if (files.length > policy.maxFiles) {
    return {
      status: 413,
      code: 'limit_files',
      detail: `Your ${tier} plan allows up to ${policy.maxFiles} file${policy.maxFiles === 1 ? '' : 's'} per job.`,
    };
  }
  const limit = maxBytes(req, globalMaxMb);
  for (const f of files) {
    if (f.size > limit) {
      return {
        status: 413,
        code: 'limit_file_size',
        detail: `${f.originalname || 'File'} exceeds the ${policy.maxFileMb} MB limit of your ${tier} plan.`,
      };
    }
  }
  return null;
}

/** Count a successful job against the daily quota and keep history for signed-in users. */
export async function recordSuccess(req: Request, slug: string, fileName: string, size: number) {
  if (!req.pdfgo) return;
  try {
    const db = await getDb();
    await bumpUsage(db, req.pdfgo.usageKey);
    if (req.pdfgo.user) await recordConversion(db, req.pdfgo.user.id, slug, fileName, size);
  } catch (err) {
    console.error('[quota] could not record usage', err);
  }
}
