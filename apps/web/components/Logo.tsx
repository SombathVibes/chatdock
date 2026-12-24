/** The ChatDock mark: a chat bubble in a dock. Size and shadow come from className. */
export function Logo({ className }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/chatdock-icon.svg" alt="ChatDock" className={className} draggable={false} />;
}
