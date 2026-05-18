import { LiveOptions } from "./LiveOptions";

export default function Home() {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 font-sans">
      <main className="max-w-2xl mx-auto px-6 py-10">
        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight">
            Terrassa amb seient
          </h1>
          <p className="text-zinc-400 text-sm mt-1">
            Pròxim tren a Provença que et porta a Terrassa sense aixecar-te.
          </p>
        </header>
        <LiveOptions />
      </main>
    </div>
  );
}
