// The files the app asks its server for: exporting a meeting and the example minutes template. Here
// those requests (and only those) are answered in the page, by the same code; they never leave the
// browser.
const meetingExport = () => import("@/app/api/meetings/[id]/export/route");
const exampleTemplate = () => import("@/app/api/minutes-template/example/route");
/** The code that moves the assistant along (joining, recording, summary), which the app loads late. */
const assistantSteps = () => import("@/server/recall-webhooks");

const EXPORT = /^\/api\/meetings\/([^/]+)\/export\?/;
const EXAMPLE = "/api/minutes-template/example";

/** After opening, with the page idle: that way everything works even offline. */
export const prepareOffline = () =>
  void setTimeout(
    () => Promise.all([assistantSteps(), meetingExport(), exampleTemplate()]).catch(() => {}),
    1500,
  );

async function downloadExample() {
  const response = await (await exampleTemplate()).GET();
  const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name ?? "template.docx";
  link.click();
  URL.revokeObjectURL(url);
}

export function installExport() {
  const network = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const id = typeof input === "string" && EXPORT.exec(input)?.[1];
    if (!id) return network(input, init);
    const { GET } = await meetingExport();
    return GET(new Request(new URL(input, window.location.origin)), {
      params: Promise.resolve({ id: decodeURIComponent(id) }),
    });
  };
  // The example is a plain link, which would leave the demo for an address that does not exist.
  document.addEventListener(
    "click",
    (event) => {
      const link = event.target instanceof Element && event.target.closest("a");
      if (!link || link.getAttribute("href") !== EXAMPLE) return;
      event.preventDefault();
      downloadExample().catch((error) => console.error(error));
    },
    true,
  );
}
