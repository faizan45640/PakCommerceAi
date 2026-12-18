import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy — PakCommerce AI",
  description: "Privacy policy for PakCommerce AI and its WhatsApp Business integration.",
};

export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-sm leading-relaxed">
      <h1 className="text-2xl font-semibold tracking-tight">Privacy Policy — PakCommerce AI</h1>
      <p className="text-muted-foreground mt-2">Last updated: December 18, 2026</p>

      <section className="mt-8 space-y-3">
        <h2 className="text-base font-medium">1. Overview</h2>
        <p>
          PakCommerce AI is an ecommerce operations platform for online sellers. This policy explains what data we
          process when sellers use our dashboard and when buyers message a connected WhatsApp Business number.
        </p>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-base font-medium">2. Information We Collect</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Seller account data:</strong> name, email address, and workspace details provided during sign-up.
          </li>
          <li>
            <strong>Business &amp; catalogue data:</strong> products, stock levels, orders, and store policy text
            configured by the seller.
          </li>
          <li>
            <strong>WhatsApp conversation data:</strong> buyer phone number, profile name, message text, delivery
            statuses, and order details shared during a chat.
          </li>
        </ul>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-base font-medium">3. How We Use Data</h2>
        <p>
          Data is used solely to deliver seller-requested operations: answering product and policy inquiries, creating
          and confirming orders, and displaying conversation history to the seller. We do not sell personal data to
          third parties.
        </p>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-base font-medium">4. Tenant Isolation &amp; Security</h2>
        <p>
          Each seller workspace is isolated in PostgreSQL using Row-Level Security (RLS). Webhook payloads from Meta
          WhatsApp Cloud API are verified using cryptographic signatures before processing.
        </p>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-base font-medium">5. Data Retention &amp; Deletion</h2>
        <p>
          Sellers may archive chats or request deletion of workspace data at any time. Buyers may ask the seller to
          stop automated messaging or remove their contact details from the workspace.
        </p>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-base font-medium">6. Contact</h2>
        <p>
          For privacy or data-deletion requests, contact the PakCommerce AI team at{" "}
          <a className="underline" href="mailto:faizan4564069@gmail.com">
            faizan4564069@gmail.com
          </a>
          .
        </p>
      </section>
    </main>
  );
}
