import Link from "next/link";

export default function Home() {
  return (
    <main className="landing-page">
      <section className="login-card" aria-labelledby="landing-heading">
        <div className="brand-mark" aria-hidden="true">
          N
        </div>
        <div className="copy">
          <p className="eyebrow">Nighthawk</p>
          <h1 id="landing-heading">Platform status</h1>
          <p>
            Nighthawk has no login of its own. Access is controlled outside
            Nighthawk by your deployment&apos;s access gate. If you already have
            access there, continue to the dashboard.
          </p>
        </div>
        <Link className="login-button" href="/dashboard">
          Continue to dashboard
        </Link>
      </section>
    </main>
  );
}
