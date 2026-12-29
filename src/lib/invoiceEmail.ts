/**
 * Puts the invoice PDF in private storage and returns a time-limited link.
 * Throws when that fails: an invoice mail must never go out without its PDF.
 */
export const INVOICE_LINK_DAYS = 30;

type StorageError = { message: string } | null;
export interface InvoiceBucket {
  upload(path: string, body: Blob, options: { contentType: string }): PromiseLike<{ error: StorageError }>;
  createSignedUrl(path: string, expiresIn: number): PromiseLike<{ data: { signedUrl: string } | null; error: StorageError }>;
}

export async function uploadInvoicePdf(
  bucket: InvoiceBucket,
  invoice: { id: string; company_id: string; invoice_number: string },
  pdf: Blob,
  now: number = Date.now(),
): Promise<string> {
  // A new path per send: an older link keeps showing the document it was sent with.
  const name = invoice.invoice_number.replace(/[^A-Za-z0-9._-]+/g, '-');
  const path = `${invoice.company_id}/${invoice.id}/${now}/${name}.pdf`;
  const { error } = await bucket.upload(path, pdf, { contentType: 'application/pdf' });
  if (error) throw new Error(`Invoice PDF upload failed: ${error.message}`);
  const { data, error: signError } = await bucket.createSignedUrl(path, INVOICE_LINK_DAYS * 86_400);
  if (signError || !data?.signedUrl) throw new Error(`Invoice PDF link failed: ${signError?.message ?? 'no link'}`);
  return data.signedUrl;
}
