import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

export const metadata: Metadata = {
  title: 'Privacy Policy · ChatDock',
  description: 'What ChatDock stores, why, and how to have your data deleted',
};

/** Shown to everyone. Each copy of ChatDock sets its own; without one there is no page. */
const email = process.env.CONTACT_EMAIL?.trim();

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mt-9 scroll-mt-6">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <div className="mt-3 space-y-3 [&_li]:mt-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5">{children}</div>
    </section>
  );
}

export default function PrivacyPage() {
  if (!email) notFound();
  const contact = (
    <a href={`mailto:${email}`} className="font-medium break-words text-[var(--accent)] underline underline-offset-2">
      {email}
    </a>
  );

  return (
    <main className="min-h-screen bg-[var(--bg)] px-4 py-8 sm:py-14">
      <article className="mx-auto max-w-2xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-[15px] leading-relaxed sm:p-10">
        <h1 className="text-2xl font-semibold tracking-tight">Privacy Policy</h1>
        <p className="mt-1.5 text-sm text-[var(--muted)]">ChatDock · Last updated 24 December 2026</p>

        <p className="mt-6">
          ChatDock is a free, non-commercial inbox. Teams use it to read and answer messages sent to their own Facebook Pages and
          Telegram bots in one place. This policy covers people who write to those Pages, bots and groups, and the team members
          who answer them. Each team decides which Pages and bots it connects and how it answers you.
        </p>

        <Section title="What we store">
          <ul>
            <li>
              <b>If you write to a connected Facebook Page:</b> your name and profile photo, the ID Facebook gives you for that
              Page, your messages and their times, and the photos, voice messages and files you send.
            </li>
            <li>
              <b>If you write to a team&apos;s Telegram bot, or in a group or account connected to it:</b> your name, username and
              Telegram ID, your messages and their times, any location you share, and references to the files you send.
            </li>
            <li>
              <b>If you manage a Facebook Page and connect it:</b> the Page&apos;s name, ID and access token. The token is stored
              encrypted.
            </li>
            <li>
              <b>If you connect a Telegram bot:</b> the bot&apos;s name, ID and token. The token is stored encrypted.
            </li>
            <li>
              <b>If you are a team member:</b> your username, display name, role, a protected (hashed) form of your password, and
              your logins, including browser type.
            </li>
          </ul>
        </Section>

        <Section title="How we use it">
          <p>
            Only to show conversations to the team, to send their replies, and to keep the inbox secure. We do not sell your data,
            use it for advertising, or build profiles of you.
          </p>
        </Section>

        <Section title="Who can see it">
          <p>
            Only the team you wrote to can read your messages in ChatDock; other teams cannot. The person who runs ChatDock can
            reach the stored data when needed to keep it working or to answer a request like yours. These services also process
            data so that ChatDock can work:
          </p>
          <ul>
            <li>
              <b>Meta (Facebook)</b> and <b>Telegram</b> deliver the messages.
            </li>
            <li>
              <b>Vercel</b> runs the website, <b>Neon</b> holds the database, and <b>Cloudflare</b> holds files and sends live
              updates.
            </li>
            <li>
              <b>OpenStreetMap</b> provides the map picture when a team member views a shared location. <b>Google Maps</b> opens
              if they ask for directions.
            </li>
            <li>When a message has a link, ChatDock may open that website to show a preview.</li>
          </ul>
          <p>We may also share data if the law requires it.</p>
        </Section>

        <Section title="Cookies">
          <p>
            We use one cookie, to keep team members logged in. There are no advertising or tracking cookies. People who write to a
            Page or bot get no cookies from us.
          </p>
        </Section>

        <Section title="How long we keep it">
          <p>
            Conversations are kept until they are deleted or someone asks us to delete them. Disconnecting a Facebook Page removes
            its access token and stops new messages, but earlier conversations stay until they are deleted.
          </p>
        </Section>

        <Section id="delete" title="How to delete your data">
          <ol>
            <li>Send an email to {contact} with the subject &ldquo;Delete my data&rdquo;.</li>
            <li>
              Tell us the name you use on Facebook or Telegram, and which Page, bot or group you wrote to. Please don&apos;t send
              passwords or identity documents.
            </li>
            <li>We may ask you to send a short message from that account, to check that it is yours.</li>
            <li>We delete your data from ChatDock within 30 days and reply when it is done.</li>
          </ol>
          <p>
            This does not delete the copies that Facebook or Telegram keep. You can delete those in their own apps. If you
            connected a Facebook Page, you can also remove our app in your Facebook settings, under Business Integrations.
          </p>
        </Section>

        <Section title="Your questions">
          <p>To see or correct the data we hold about you, or to ask anything about this policy, write to {contact}.</p>
          <p>If this policy changes, we will update this page and the date at the top.</p>
        </Section>

        <p className="mt-10 border-t border-[var(--border)] pt-5 text-sm">
          <Link href="/login" className="text-[var(--muted)] underline underline-offset-2 hover:text-[var(--text)]">
            Team login
          </Link>
        </p>
      </article>
    </main>
  );
}
