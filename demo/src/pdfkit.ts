import PDFDocument, { registerStdFonts } from "pdfkit-browser";
import Helvetica from "pdfkit/standard-fonts/Helvetica";
import HelveticaBold from "pdfkit/standard-fonts/HelveticaBold";

// PDFKit for the browser comes without fonts: these are the two the exports use.
registerStdFonts(Helvetica, HelveticaBold);

export default PDFDocument;
