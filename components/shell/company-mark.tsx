// Client company logo in the top bar, next to the app name: up to 32 px high, only when the admin
// turns it on and has uploaded one. Below 1024 px it shrinks to the space left before the bell.
export function CompanyMark({ name, src }: { name: string; src: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- file from the bucket, free size
    <img
      src={src}
      alt={name}
      className="h-8 w-auto max-w-40 object-contain max-lg:min-w-0 max-lg:shrink"
    />
  );
}
