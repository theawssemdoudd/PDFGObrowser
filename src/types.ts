export interface ToolSpec {
  slug: string;
  title: string;
  ar: string;
  subtitle: string;
  ar_subtitle?: string;
  ext: string[];
  out: string;
  group: string;
  multiple: boolean;
  min: number;
}

export interface StagedFile {
  name: string;
  data: Buffer;
}

export interface ConvertOptions {
  ranges?: string;
  compression?: string;
  quality?: number;
  dpi?: number;
  ocr_lang?: string;
  signal?: AbortSignal;
}

export interface ConvertResult {
  data: Buffer;
  filename: string;
  mimeType: string;
  note?: string;
}
