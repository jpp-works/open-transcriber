declare module "*.data?url" {
  const url: string;
  export default url;
}

// Made by demo/snapshot.ts when building: the types can be checked before that, as CI does.
declare module "*/generated/calendars.json" {
  const calendars: unknown;
  export default calendars;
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
