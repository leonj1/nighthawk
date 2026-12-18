import { getPlatforms } from "../lib/server/monitor.ts";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const platforms = await getPlatforms();
  const instances = platforms.flatMap((platform) =>
    platform.instances.map((instance) => ({ platform, instance })),
  );

  return (
    <main className="events-page">
      <aside className="events-instance" aria-labelledby="event-instance-name">
        <h1 id="event-instance-name">Monitored instances</h1>
        {instances.length ? (
          <ul>{instances.map(({ platform, instance }) => (
            <li key={`${platform.id}:${instance}`}>{platform.name}: {instance}</li>
          ))}</ul>
        ) : <p>No monitored instances yet.</p>}
      </aside>
      <section className="events-panel" aria-labelledby="events-heading">
        <h2 id="events-heading">Monitoring events</h2>
        <div className="events-feed">
          <p>No events are recorded by the monitoring system.</p>
        </div>
      </section>
    </main>
  );
}
