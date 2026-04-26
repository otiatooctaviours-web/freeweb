const SUBMISSION_LIMIT = 5;
const SCREENSHOT_MAX_BYTES = 10 * 1024 * 1024;
const COUNTER_KEY = "web-redesign-offer-count";
const WEBSITE_URL_PATTERN =
  /^https:\/\/(?:www\.)?[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+(?:[/?#].*)?$/i;
const EMAIL_TO = "info@ggmarketing.co.ke";
const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

let databaseReady = false;

const memoryStore = globalThis.__GG_WEB_REDESIGN_OFFER__ ?? {
  count: 0,
};

globalThis.__GG_WEB_REDESIGN_OFFER__ = memoryStore;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (character) => {
    const map = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return map[character] ?? character;
  });

const sanitizeFilename = (name) =>
  String(name || "website-screenshot")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);

const toBase64 = (arrayBuffer) => {
  const bytes = new Uint8Array(arrayBuffer);
  const chunkSize = 0x8000;
  let binary = "";

  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }

  return btoa(binary);
};

const ensureDatabase = async (db) => {
  if (!db || databaseReady) {
    return;
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS web_redesign_offer_submissions (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      website_url TEXT NOT NULL,
      screenshot_name TEXT NOT NULL,
      screenshot_size INTEGER NOT NULL,
      goals TEXT NOT NULL,
      email_status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );
  `);

  databaseReady = true;
};

const getCount = async (env) => {
  if (env.SUBMISSIONS_DB) {
    await ensureDatabase(env.SUBMISSIONS_DB);
    const row = await env.SUBMISSIONS_DB.prepare(
      "SELECT COUNT(*) AS count FROM web_redesign_offer_submissions"
    ).first();
    return Number(row?.count ?? 0);
  }

  if (env.SUBMISSIONS_KV) {
    const storedCount = await env.SUBMISSIONS_KV.get(COUNTER_KEY);
    return Number(storedCount ?? 0);
  }

  return Number(memoryStore.count ?? 0);
};

const reserveSubmission = async (env, payload) => {
  const createdAt = new Date().toISOString();

  if (env.SUBMISSIONS_DB) {
    await ensureDatabase(env.SUBMISSIONS_DB);
    const result = await env.SUBMISSIONS_DB.prepare(
      `
        INSERT INTO web_redesign_offer_submissions (
          id,
          full_name,
          email,
          website_url,
          screenshot_name,
          screenshot_size,
          goals,
          created_at
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (
          SELECT COUNT(*) FROM web_redesign_offer_submissions
        ) < ?
      `
    )
      .bind(
        payload.id,
        payload.fullName,
        payload.email,
        payload.websiteUrl,
        payload.screenshotName,
        payload.screenshotSize,
        payload.goals,
        createdAt,
        SUBMISSION_LIMIT
      )
      .run();

    const accepted = Number(result?.meta?.changes ?? 0) > 0;

    if (!accepted) {
      return {
        accepted: false,
        remaining: 0,
      };
    }

    const count = await getCount(env);

    return {
      accepted: true,
      remaining: Math.max(SUBMISSION_LIMIT - count, 0),
    };
  }

  if (env.SUBMISSIONS_KV) {
    const currentCount = await getCount(env);

    if (currentCount >= SUBMISSION_LIMIT) {
      return {
        accepted: false,
        remaining: 0,
      };
    }

    await env.SUBMISSIONS_KV.put(COUNTER_KEY, String(currentCount + 1));

    return {
      accepted: true,
      remaining: Math.max(SUBMISSION_LIMIT - (currentCount + 1), 0),
    };
  }

  if (memoryStore.count >= SUBMISSION_LIMIT) {
    return {
      accepted: false,
      remaining: 0,
    };
  }

  memoryStore.count += 1;

  return {
    accepted: true,
    remaining: Math.max(SUBMISSION_LIMIT - memoryStore.count, 0),
  };
};

const releaseSubmission = async (env, payloadId) => {
  if (env.SUBMISSIONS_DB) {
    await ensureDatabase(env.SUBMISSIONS_DB);
    await env.SUBMISSIONS_DB.prepare(
      "DELETE FROM web_redesign_offer_submissions WHERE id = ?"
    )
      .bind(payloadId)
      .run();
    return;
  }

  if (env.SUBMISSIONS_KV) {
    const currentCount = await getCount(env);
    await env.SUBMISSIONS_KV.put(COUNTER_KEY, String(Math.max(currentCount - 1, 0)));
    return;
  }

  memoryStore.count = Math.max((memoryStore.count ?? 0) - 1, 0);
};

const markSubmissionSent = async (env, payloadId) => {
  if (!env.SUBMISSIONS_DB) {
    return;
  }

  await ensureDatabase(env.SUBMISSIONS_DB);
  await env.SUBMISSIONS_DB.prepare(
    "UPDATE web_redesign_offer_submissions SET email_status = 'sent' WHERE id = ?"
  )
    .bind(payloadId)
    .run();
};

const buildEmailBody = (payload) => {
  const escapedName = escapeHtml(payload.fullName);
  const escapedEmail = escapeHtml(payload.email);
  const escapedWebsite = escapeHtml(payload.websiteUrl);
  const escapedGoals = escapeHtml(payload.goals).replace(/\n/g, "<br />");

  return {
    text: [
      "New free web redesign submission",
      "",
      `Name: ${payload.fullName}`,
      `Email: ${payload.email}`,
      `Website: ${payload.websiteUrl}`,
      "",
      "Goals:",
      payload.goals,
    ].join("\n"),
    html: `
      <h2>New Free Web Redesign Submission</h2>
      <p><strong>Name:</strong> ${escapedName}</p>
      <p><strong>Email:</strong> ${escapedEmail}</p>
      <p><strong>Website:</strong> <a href="${escapedWebsite}">${escapedWebsite}</a></p>
      <p><strong>Goals:</strong><br />${escapedGoals}</p>
    `,
  };
};

const sendSubmissionEmail = async (env, payload) => {
  const emailApiToken = env.CLOUDFLARE_EMAIL_API_TOKEN;
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  const fromAddress = env.EMAIL_FROM;

  if (!emailApiToken || !accountId || !fromAddress) {
    throw new Error(
      "Email delivery is not configured. Add CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_EMAIL_API_TOKEN, and EMAIL_FROM."
    );
  }

  const body = buildEmailBody(payload);
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${emailApiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: {
          email: fromAddress,
          name: "G&G Marketing Website",
        },
        personalizations: [
          {
            to: [{ email: EMAIL_TO }],
          },
        ],
        subject: "New Free Web Redesign Submission",
        content: [
          {
            type: "text/plain",
            value: body.text,
          },
          {
            type: "text/html",
            value: body.html,
          },
        ],
        attachments: [
          {
            filename: payload.screenshotName,
            type: payload.screenshotType,
            disposition: "attachment",
            content: payload.screenshotContent,
          },
        ],
      }),
    }
  );

  if (!response.ok) {
    const responseText = await response.text();
    throw new Error(`Email delivery failed: ${responseText}`);
  }
};

const validatePayload = (formData) => {
  const company = String(formData.get("company") ?? "").trim();

  if (company) {
    throw new Error("Invalid submission.");
  }

  const fullName = String(formData.get("fullName") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const websiteUrl = String(formData.get("websiteUrl") ?? "").trim();
  const goals = String(formData.get("goals") ?? "").trim();
  const screenshot = formData.get("screenshot");

  if (fullName.length < 2 || fullName.length > 120) {
    throw new Error("Enter a valid full name.");
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    throw new Error("Enter a valid email address.");
  }

  if (!WEBSITE_URL_PATTERN.test(websiteUrl) || websiteUrl.length > 2048) {
    throw new Error("Website link must be a full https:// address.");
  }

  if (goals.length < 40 || goals.length > 2000) {
    throw new Error("Tell us what needs improvement in at least 40 characters.");
  }

  if (!(screenshot instanceof File)) {
    throw new Error("Attach a website screenshot.");
  }

  if (!ALLOWED_IMAGE_TYPES.has(screenshot.type)) {
    throw new Error("Only PNG, JPG, or WEBP screenshots are accepted.");
  }

  if (screenshot.size > SCREENSHOT_MAX_BYTES) {
    throw new Error("Screenshot size must be 10MB or less.");
  }

  return {
    id: crypto.randomUUID(),
    fullName,
    email,
    websiteUrl,
    goals,
    screenshot,
  };
};

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === "GET") {
    const count = await getCount(env);
    return json({
      limitReached: count >= SUBMISSION_LIMIT,
      remaining: Math.max(SUBMISSION_LIMIT - count, 0),
    });
  }

  if (request.method !== "POST") {
    return json({ message: "Method not allowed." }, 405);
  }

  const currentCount = await getCount(env);

  if (currentCount >= SUBMISSION_LIMIT) {
    return json({ message: "Maximum submissions reached." }, 429);
  }

  let payload;

  try {
    const formData = await request.formData();
    payload = validatePayload(formData);
  } catch (error) {
    return json({ message: error.message || "Invalid submission." }, 400);
  }

  const screenshotBuffer = await payload.screenshot.arrayBuffer();

  const preparedPayload = {
    ...payload,
    screenshotName: sanitizeFilename(payload.screenshot.name),
    screenshotSize: payload.screenshot.size,
    screenshotType: payload.screenshot.type,
    screenshotContent: toBase64(screenshotBuffer),
  };

  const reservation = await reserveSubmission(env, preparedPayload);

  if (!reservation.accepted) {
    return json({ message: "Maximum submissions reached." }, 429);
  }

  try {
    await sendSubmissionEmail(env, preparedPayload);
    await markSubmissionSent(env, preparedPayload.id);

    return json({
      message: "Submission received. We will review your website and contact you soon.",
      limitReached: reservation.remaining === 0,
    });
  } catch (error) {
    await releaseSubmission(env, preparedPayload.id);

    return json(
      {
        message:
          error.message || "We could not send your submission right now. Please try again.",
      },
      500
    );
  }
}
