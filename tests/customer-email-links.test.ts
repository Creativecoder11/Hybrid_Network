import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  adminTicketOpenedEmailHtml,
  inviteEmailHtml,
  invoiceEmailHtml,
  invoiceReminderEmailHtml,
  passwordResetEmailHtml,
  temporaryCredentialsEmailHtml,
  usageAlertEmail,
} from "@/emails/templates";
import { customerLoginUrl, customerPortalUrl } from "@/lib/portal/urls";

const LOGIN = "https://login.hybridnetworks.net.au/login";
const ADMIN = "https://admin.hybridnetworks.net.au/";
const env = process.env as Record<string, string | undefined>;
const KEYS = ["CUSTOMER_PORTAL_URL", "ADMIN_PORTAL_URL", "NEXT_PUBLIC_APP_URL", "NODE_ENV"];
const original = Object.fromEntries(KEYS.map((k) => [k, env[k]]));

function setEnv(values: Record<string, string>) {
  for (const k of KEYS) delete env[k];
  Object.assign(env, values);
}

afterEach(() => {
  for (const k of KEYS) {
    if (original[k] === undefined) delete env[k];
    else env[k] = original[k];
  }
});

test("the customer login URL never resolves to the admin domain", () => {
  const cases: Record<string, string>[] = [
    { CUSTOMER_PORTAL_URL: "https://login.hybridnetworks.net.au/", ADMIN_PORTAL_URL: ADMIN },
    { CUSTOMER_PORTAL_URL: LOGIN },
    { NEXT_PUBLIC_APP_URL: ADMIN },
    { CUSTOMER_PORTAL_URL: ADMIN, ADMIN_PORTAL_URL: ADMIN, NEXT_PUBLIC_APP_URL: ADMIN },
    { CUSTOMER_PORTAL_URL: "not a url" },
    { NEXT_PUBLIC_APP_URL: "http://localhost:3000", NODE_ENV: "production" },
    {},
  ];
  for (const values of cases) {
    setEnv(values);
    assert.equal(customerLoginUrl(), LOGIN, JSON.stringify(values));
  }
  setEnv({ NEXT_PUBLIC_APP_URL: "http://localhost:3000", NODE_ENV: "development" });
  assert.equal(customerLoginUrl(), "http://localhost:3000/login");
});

test("every customer email links to the customer login and never to the admin domain", () => {
  setEnv({ ADMIN_PORTAL_URL: ADMIN, NEXT_PUBLIC_APP_URL: ADMIN });
  const invoice = { name: "Jo", invoiceNumber: "INV-1", amount: "$10.00", dueDate: "1 Jan 2027" };
  const emails = {
    invitation: temporaryCredentialsEmailHtml({
      name: "Jo", email: "jo@example.com", temporaryPassword: "HN-TEST#abcd", expiresAt: "1 Jan 2027",
    }),
    invite: inviteEmailHtml({ name: "Jo", actionUrl: customerPortalUrl("/set-password/t") }),
    reset: passwordResetEmailHtml({ name: "Jo", actionUrl: customerPortalUrl("/reset-password/t"), isCustomer: true }),
    invoice: invoiceEmailHtml(invoice),
    reminder: invoiceReminderEmailHtml(invoice),
    ticket: adminTicketOpenedEmailHtml({
      name: "Jo", ticketNumber: "T-1", subject: "s", message: "m", portalUrl: customerPortalUrl("/portal/support/1"),
    }),
    usage: usageAlertEmail({ threshold: 50, accountNumber: "A" }).html,
  };
  for (const [name, html] of Object.entries(emails)) {
    assert.ok(html.includes(`href="${LOGIN}"`), name);
    assert.ok(!html.includes("admin.hybridnetworks"), name);
    assert.ok(html.includes('src="https://login.hybridnetworks.net.au/hybrid-logo.png"'), name);
  }
});
