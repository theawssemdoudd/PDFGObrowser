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
  password?: string;
  owner_password?: string;
  watermark_text?: string;
  watermark_opacity?: number;
  watermark_position?: string;
  page_order?: string;
  page_number_pos?: string;
  page_number_format?: string;
  page_number_start?: number;
  annotations?: string;
  target_format?: string;
  image_edits?: string;
  signal?: AbortSignal;
}

export interface ConvertResult {
  data: Buffer;
  filename: string;
  mimeType: string;
  note?: string;
}
