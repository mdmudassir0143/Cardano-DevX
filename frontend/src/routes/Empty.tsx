// Empty route bodies for F2; later tasks replace each with its page.
export default function Empty({ title }: { title: string }) {
  return (
    <section>
      <h1 className="text-h1">{title}</h1>
      <p className="mt-3 text-body text-guilloche-light">This page is built in a later step.</p>
    </section>
  );
}
