import Link from "next/link";

export default function IndexPage() {
  return (
    <main
      style={{
        maxWidth: 640,
        margin: "80px auto",
        padding: "0 16px",
        font: '15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        color: "#1a202c",
      }}
    >
      <h1 style={{ fontSize: 22 }}>JourneyOS v0.1</h1>
      <p>Internal journey and revenue tool.</p>
      <p>
        <Link href="/timeline">Open the lead timeline →</Link>
      </p>
    </main>
  );
}
