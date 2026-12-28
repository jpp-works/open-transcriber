declare module "*.data?url" {
  const url: string;
  export default url;
}

declare module "@prisma/client/runtime/query_compiler_fast_bg.postgresql.wasm-base64.mjs";

declare module "pdfkit-browser" {
  import PDFDocument from "pdfkit";
  export default PDFDocument;
  export function registerStdFonts(...fonts: unknown[]): void;
}
declare module "pdfkit/standard-fonts/*" {
  const font: unknown;
  export default font;
}
