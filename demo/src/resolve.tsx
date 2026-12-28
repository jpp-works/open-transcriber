import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";

// The app screens are server components: `async` functions that read the data and return the
// screen. React does not run them in the browser, so they run here, before being shown: the screen
// is walked through, each `async` component is awaited, and only the browser ones are left.

const isAsync = (type: unknown): type is (props: object) => Promise<ReactNode> =>
  typeof type === "function" && type.constructor.name === "AsyncFunction";

export async function resolveTree(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolveTree));
  if (!isValidElement(node)) return node;
  const element = node as ReactElement<Record<string, unknown>>;

  if (isAsync(element.type)) {
    const result = await resolveTree(await element.type(element.props));
    // The key belongs to the component (e.g. a Management tab): it is passed on to what the
    // component returns.
    return element.key !== null && isValidElement(result)
      ? cloneElement(result, { key: element.key })
      : result;
  }

  // Elements stored in any property (children, start, end, actions…).
  const changed: Record<string, unknown> = {};
  await Promise.all(
    Object.entries(element.props).map(async ([name, value]) => {
      if (!isValidElement(value) && !Array.isArray(value)) return;
      // Data lists (table rows) stay as they are.
      if (
        Array.isArray(value) &&
        !value.some((item) => isValidElement(item) || Array.isArray(item))
      )
        return;
      const next = await resolveTree(value as ReactNode);
      if (next !== value) changed[name] = next;
    }),
  );
  if (Object.keys(changed).length === 0) return element;
  const { children, ...props } = changed;
  if (!("children" in changed)) return cloneElement(element, props);
  return Array.isArray(children)
    ? cloneElement(element, props, ...(children as ReactNode[]))
    : cloneElement(element, props, children as ReactNode);
}
