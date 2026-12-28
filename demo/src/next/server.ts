type Task = Promise<unknown> | (() => unknown);

/** What Next runs after the response (e.g. writing a summary): here, right after the action. */
export function after(task: Task) {
  if (typeof task !== "function") return;
  setTimeout(() => {
    Promise.resolve()
      .then(task)
      .catch((error) => console.error(error));
  }, 0);
}
