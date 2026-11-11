/** Small inline icon set (24×24, currentColor), so controls look the same on every platform. */
const PATHS: Record<string, string> = {
  play: "M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z",
  stop: "M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z",
  record: "M12 5.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13z",
  toStart:
    "M6 6h2v12H6zM20 6.5v11a1 1 0 0 1-1.55.83L10 12.83a1 1 0 0 1 0-1.66l8.45-5.5A1 1 0 0 1 20 6.5z",
  prev: "M17 6.5v11a1 1 0 0 1-1.55.83L7 12.83a1 1 0 0 1 0-1.66l8.45-5.5A1 1 0 0 1 17 6.5z",
  next: "M7 6.5v11a1 1 0 0 0 1.55.83L17 12.83a1 1 0 0 0 0-1.66L8.55 5.67A1 1 0 0 0 7 6.5z",
  loop: "M7 7h9.6l-1.8-1.8L16.2 3.8 20.4 8l-4.2 4.2-1.4-1.4L16.6 9H7a2 2 0 0 0-2 2v1H3v-1a4 4 0 0 1 4-4zm10 10H7.4l1.8 1.8-1.4 1.4L3.6 16l4.2-4.2 1.4 1.4L7.4 15H17a2 2 0 0 0 2-2v-1h2v1a4 4 0 0 1-4 4z",
  sliders: "M4 7h9v2H4zm13 0h3v2h-3zm-2-2h2v6h-2zM4 15h3v2H4zm7 0h9v2h-9zm-2-2h2v6H9z",
  back: "M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z",
  close:
    "M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6L19 6.4 17.6 5 12 10.6z",
  mic: "M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V21h2v-3.07A7 7 0 0 0 19 11z",
  chart: "M5 19h14v2H5zM6 10h3v7H6zm5-5h3v12h-3zm5 8h3v4h-3z",
  keyboard:
    "M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zm1 2v8h16V8zm1 1h2v2H5zm3 0h2v2H8zm3 0h2v2h-2zm3 0h2v2h-2zm3 0h2v2h-2zM7 13h10v2H7z",
};

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name] ?? ""} fill="currentColor" />
    </svg>
  );
}
