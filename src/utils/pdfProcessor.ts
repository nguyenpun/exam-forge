import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;
}

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const BASE64_CHUNK_SIZE = 0x4000;

export class PdfProcessingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfProcessingError';
  }
}

export function isPdfFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  const mime = file.type.toLowerCase();
  return mime === 'application/pdf' || lowerName.endsWith('.pdf');
}

export function validatePdfFile(file: File, label = 'Tệp PDF'): void {
  if (!file || typeof file.size !== 'number') {
    throw new PdfProcessingError(`${label} không hợp lệ. Vui lòng chọn tệp PDF.`);
  }
  if (!isPdfFile(file)) {
    throw new PdfProcessingError(
      `${label} ("${file.name}") không phải định dạng PDF (.pdf).`,
    );
  }
  if (file.size === 0) {
    throw new PdfProcessingError(
      `${label} ("${file.name}") bị rỗng (0 byte). Vui lòng kiểm tra lại tệp.`,
    );
  }
  if (file.size > MAX_PDF_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new PdfProcessingError(
      `${label} ("${file.name}") có dung lượng ${sizeMb} MB, vượt quá giới hạn 20 MB.`,
    );
  }
}

export async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  if (typeof FileReader !== 'undefined') {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result);
        } else {
          reject(new PdfProcessingError('Không thể đọc dữ liệu nhị phân của tệp PDF.'));
        }
      };
      reader.onerror = () => {
        reject(reader.error ?? new PdfProcessingError('Lỗi đọc tệp PDF.'));
      };
      reader.readAsArrayBuffer(file);
    });
  }
  return new Response(file).arrayBuffer();
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];

  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(
      offset,
      Math.min(offset + BASE64_CHUNK_SIZE, bytes.length),
    );
    let chunkStr = '';
    for (let i = 0; i < slice.length; i += 1) {
      chunkStr += String.fromCharCode(slice[i] ?? 0);
    }
    chunks.push(chunkStr);
  }

  return btoa(chunks.join(''));
}

/**
 * Converts a PDF File into a pure base64 string (without data URL prefix).
 */
export async function pdfToBase64(file: File): Promise<string> {
  validatePdfFile(file);
  let buffer: ArrayBuffer;
  try {
    buffer = await readFileAsArrayBuffer(file);
  } catch {
    throw new PdfProcessingError(
      `Không thể đọc tệp "${file.name}". Tệp có thể bị hỏng hoặc bị khóa quyền truy cập.`,
    );
  }

  if (buffer.byteLength === 0) {
    throw new PdfProcessingError(`Tệp "${file.name}" không có dữ liệu.`);
  }

  return arrayBufferToBase64(buffer);
}

export interface PdfToJpegOptions {
  scale?: number;
  quality?: number;
  maxPages?: number;
}

/**
 * Renders PDF pages to compressed base64 JPEG images (without data URL prefix).
 * Useful for OpenAI-compatible Vision endpoints that do not accept raw PDF files.
 */
export async function pdfToJpegPages(
  file: File,
  options: PdfToJpegOptions = {},
): Promise<string[]> {
  validatePdfFile(file);
  if (typeof document === 'undefined') {
    throw new PdfProcessingError(
      'Chuyển đổi PDF sang ảnh cần môi trường trình duyệt (Canvas API).',
    );
  }

  const scale = options.scale ?? 2.0;
  const quality = options.quality ?? 0.85;
  const maxPages = options.maxPages ?? 20;

  const buffer = await readFileAsArrayBuffer(file);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });

  let pdfDocument: pdfjsLib.PDFDocumentProxy | null = null;
  try {
    pdfDocument = await loadingTask.promise;
    const pageCount = Math.min(pdfDocument.numPages, maxPages);
    const pages: string[] = [];

    for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
      const page = await pdfDocument.getPage(pageNum);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));

      const context = canvas.getContext('2d');
      if (!context) {
        page.cleanup?.();
        throw new PdfProcessingError('Không thể khởi tạo Canvas 2D để render trang PDF.');
      }

      await page.render({
        canvasContext: context,
        canvas,
        viewport,
      }).promise;

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
      pages.push(base64);

      canvas.width = 0;
      canvas.height = 0;
      page.cleanup?.();
    }

    return pages;
  } catch (err) {
    if (err instanceof PdfProcessingError) throw err;
    throw new PdfProcessingError(
      `Không thể render các trang của tệp "${file.name}". Tệp PDF có thể bị lỗi hoặc được đặt mật khẩu.`,
    );
  } finally {
    await pdfDocument?.destroy();
  }
}

/**
 * Extracts plain text from all pages of a PDF file using pdfjs-dist.
 * Used as a token-saving fallback when pdfIngestionMode === 'text'.
 */
export async function extractPdfText(file: File): Promise<string> {
  validatePdfFile(file);
  const buffer = await readFileAsArrayBuffer(file);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });

  let pdfDocument: pdfjsLib.PDFDocumentProxy | null = null;
  try {
    pdfDocument = await loadingTask.promise;
    const pageTexts: string[] = [];

    for (let pageNum = 1; pageNum <= pdfDocument.numPages; pageNum += 1) {
      const page = await pdfDocument.getPage(pageNum);
      const textContent = await page.getTextContent();
      const strings = textContent.items
        .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
        .filter(Boolean);
      pageTexts.push(`--- Trang ${pageNum} ---\n${strings.join(' ')}`);
      page.cleanup?.();
    }

    return pageTexts.join('\n\n').trim();
  } catch (err) {
    if (err instanceof PdfProcessingError) throw err;
    throw new PdfProcessingError(
      `Không thể trích xuất văn bản từ tệp "${file.name}". Tệp PDF có thể là ảnh quét hoặc bị mã hóa.`,
    );
  } finally {
    await pdfDocument?.destroy();
  }
}
