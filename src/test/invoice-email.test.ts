import { describe, expect, it, vi } from 'vitest';
import { uploadInvoicePdf } from '@/lib/invoiceEmail';
import { sumReceived } from '@/hooks/api/useFinance';

const invoice = { id: 'inv1', company_id: 'co1', invoice_number: 'INV/2026 1' };
const bucket = (uploadError: string | null, signError: string | null) => ({
  upload: vi.fn(async () => ({ error: uploadError ? { message: uploadError } : null })),
  createSignedUrl: vi.fn(async () => ({
    data: signError ? null : { signedUrl: 'https://x/signed' },
    error: signError ? { message: signError } : null,
  })),
});

describe('invoice PDF for email', () => {
  it('returns a signed link under the company folder', async () => {
    const b = bucket(null, null);
    await expect(uploadInvoicePdf(b, invoice, new Blob(['x']), 42)).resolves.toBe('https://x/signed');
    expect(b.upload).toHaveBeenCalledWith('co1/inv1/42/INV-2026-1.pdf', expect.any(Blob), { contentType: 'application/pdf' });
  });

  it('throws when the upload fails, so nothing is sent', async () => {
    const b = bucket('Bucket not found', null);
    await expect(uploadInvoicePdf(b, invoice, new Blob(['x']))).rejects.toThrow('Bucket not found');
    expect(b.createSignedUrl).not.toHaveBeenCalled();
  });

  it('throws when no link can be made', async () => {
    await expect(uploadInvoicePdf(bucket(null, 'denied'), invoice, new Blob(['x']))).rejects.toThrow('denied');
  });
});

describe('money received', () => {
  it('counts completed payments that were not reversed', () => {
    expect(sumReceived([
      { amount: 600, status: 'completed', reversed_at: null },
      { amount: 300, status: 'completed', reversed_at: '2026-12-01' },
      { amount: 200, status: 'pending', reversed_at: null },
      { amount: '100', status: 'completed' },
    ])).toBe(700);
  });
});
