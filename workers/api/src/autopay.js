import crypto from 'node:crypto';
import { newId, sha256, hmacSha256, timingSafeEqualHex, parseJson, conflict, bad, HttpError } from './util.js';
import { audit, getPlatformSettings } from './db.js';
import { applyPayment, ensurePeriodInvoice, planPriceFor, periodEndFor, invoiceTotals } from './billing.js';
import { publishedPlanVersion } from './entitlements.js';

export function providerName(env) {
  return env.AUTOPAY_PROVIDER || 'cashfree-sandbox';
}

export function getAutopaySecret(db, env, nowIso) {
  if (env.AUTOPAY_WEBHOOK_SECRET) return env.AUTOPAY_WEBHOOK_SECRET;
  const row = db.get("SELECT value FROM platform_settings WHERE key = 'sandbox_autopay_webhook_secret'");
  if (row) return JSON.parse(row.value);
  // Local sandbox only: generated once, stored server-side, never returned by any API.
  const secret = crypto.randomBytes(24).toString('hex');
  db.run("INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES ('sandbox_autopay_webhook_secret', ?, NULL, ?)", JSON.stringify(secret), nowIso);
  return secret;
}

export function signAutopayPayload(secret, rawBody) {
  return hmacSha256(secret, rawBody);
}

export function mandateView(m) {
  if (!m) return null;
  return { ...m, provider_ref_masked: m.provider_ref ? `${m.provider_ref.slice(0, 10)}…${m.provider_ref.slice(-4)}` : null };
}

export function mandateEvent(db, mandateId, type, detail, source, actorId, nowIso) {
  db.run('INSERT INTO mandate_events (id, mandate_id, type, detail, source, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('mev_'), mandateId, type, detail ? JSON.stringify(detail) : null, source, actorId, nowIso);
}

export function startMandateAuthorization(db, { restaurantId, planCode, cycleMonths, accepted, actorId, nowIso, env }) {
  if (!accepted) throw bad('You must accept the mandate amount and frequency to continue');
  const planVersion = publishedPlanVersion(db, planCode);
  if (!planVersion) throw bad('Unknown plan');
  const amount = planPriceFor(planVersion, cycleMonths);
  if (amount === null) throw bad('This billing cycle is not offered for the selected plan');
  const existingActive = db.get("SELECT * FROM mandates WHERE restaurant_id = ? AND status IN ('pending','active') ORDER BY created_at DESC LIMIT 1", restaurantId);
  if (existingActive && existingActive.status === 'active') {
    const match = existingActive.plan_code === planCode && existingActive.interval_months === cycleMonths && existingActive.accepted_amount_paise === amount;
    if (match) return { existing: true, mandate: existingActive, authorization_url: existingActive.status === 'pending' ? `/autopay/sandbox/authorize?ref=${existingActive.provider_ref}` : null };
    throw conflict('active_mandate_exists', 'An active AutoPay mandate already exists. Cancel it before creating a new one with different terms.');
  }
  const provider = providerName(env);
  const providerRef = `mnd_${provider.split('-')[0]}_${crypto.randomBytes(8).toString('hex')}`;
  const id = newId('mnd_');
  db.tx(() => {
    if (existingActive && existingActive.status === 'pending') {
      db.run("UPDATE mandates SET status = 'cancelled', cancelled_at = ?, cancel_reason = 'superseded', superseded_by_id = ?, updated_at = ? WHERE id = ?",
        nowIso, id, nowIso, existingActive.id);
    }
    db.run(
      `INSERT INTO mandates (id, restaurant_id, provider, provider_ref, status, accepted_amount_paise, accepted_currency, interval_months, plan_code, plan_version_id, max_amount_paise, supersedes_mandate_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pending', ?, 'INR', ?, ?, ?, ?, ?, ?, ?)`,
      id, restaurantId, provider, providerRef, amount, cycleMonths, planCode, planVersion.id, amount, existingActive?.id || null, nowIso, nowIso
    );
    if (existingActive?.id) db.run('UPDATE mandates SET superseded_by_id = ? WHERE id = ?', id, existingActive.id);
    // Authorization is still pending: keep the tenant on manual collection until the mandate is activated.
    db.run("INSERT OR IGNORE INTO payment_preferences (restaurant_id, mode, updated_by, updated_at) VALUES (?, 'manual', ?, ?)",
      restaurantId, actorId, nowIso);
    db.run('INSERT INTO provider_state (provider_ref, kind, state_json, updated_at) VALUES (?, ?, ?, ?)',
      providerRef, 'mandate', JSON.stringify({ status: 'pending', amount_paise: amount, interval_months: cycleMonths, plan_code: planCode }), nowIso);
    mandateEvent(db, id, 'mandate.authorization_started', { amount_paise: amount, interval_months: cycleMonths, plan_code: planCode, price_version_id: planVersion.id }, 'owner', actorId, nowIso);
    audit(db, { actorId, actorRole: 'owner', restaurantId, action: 'autopay.mandate_started', resourceType: 'mandate', resourceId: id, newValue: { plan_code: planCode, cycle_months: cycleMonths, amount_paise: amount }, now: nowIso });
  });
  const mandate = db.get('SELECT * FROM mandates WHERE id = ?', id);
  return { existing: false, mandate, authorization_url: `/autopay/sandbox/authorize?ref=${providerRef}`, accepted_amount_paise: amount, currency: 'INR', interval_months: cycleMonths };
}

export function processSandboxAuthorization(db, { providerRef, decision, actorId = null, nowIso }) {
  const mandate = db.get('SELECT * FROM mandates WHERE provider_ref = ?', providerRef);
  if (!mandate) throw new HttpError(404, 'not_found', 'Mandate authorization not found');
  if (mandate.status !== 'pending') throw conflict('mandate_not_pending', `Mandate is already ${mandate.status}`);
  if (!['approve', 'decline'].includes(decision)) throw bad('decision must be approve or decline');
  return db.tx(() => {
    if (decision === 'decline') {
      db.run("UPDATE mandates SET status = 'declined', cancelled_at = ?, cancel_reason = 'owner_declined', revoked_by = 'owner', updated_at = ? WHERE id = ?", nowIso, nowIso, mandate.id);
      db.run('INSERT INTO provider_state (provider_ref, kind, state_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(provider_ref) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at',
        providerRef, 'mandate', JSON.stringify({ status: 'declined' }), nowIso);
      mandateEvent(db, mandate.id, 'mandate.declined_by_owner', {}, 'owner', actorId, nowIso);
      db.run("UPDATE payment_preferences SET mode = 'manual', updated_by = ?, updated_at = ? WHERE restaurant_id = ?", actorId, nowIso, mandate.restaurant_id);
      audit(db, { actorId, actorRole: 'owner', restaurantId: mandate.restaurant_id, action: 'autopay.mandate_declined', resourceType: 'mandate', resourceId: mandate.id, now: nowIso });
      return { status: 'declined', mandate: db.get('SELECT * FROM mandates WHERE id = ?', mandate.id) };
    }
    db.run("UPDATE mandates SET status = 'active', authorized_at = ?, activated_at = ?, updated_at = ? WHERE id = ?", nowIso, nowIso, nowIso, mandate.id);
    db.run('INSERT INTO provider_state (provider_ref, kind, state_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(provider_ref) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at',
      providerRef, 'mandate', JSON.stringify({ status: 'active', amount_paise: mandate.accepted_amount_paise, interval_months: mandate.interval_months }), nowIso);
    mandateEvent(db, mandate.id, 'mandate.activated', { amount_paise: mandate.accepted_amount_paise, interval_months: mandate.interval_months }, 'provider', actorId, nowIso);
    db.run("UPDATE payment_preferences SET mode = 'autopay', updated_by = ?, updated_at = ? WHERE restaurant_id = ?", actorId, nowIso, mandate.restaurant_id);
    audit(db, { actorId, actorRole: 'owner', restaurantId: mandate.restaurant_id, action: 'autopay.mandate_activated', resourceType: 'mandate', resourceId: mandate.id, now: nowIso });
    return { status: 'active', mandate: db.get('SELECT * FROM mandates WHERE id = ?', mandate.id) };
  });
}

export function cancelMandate(db, { mandateId, reason, actorId, actorRole, source = 'operator', nowIso, provider = false }) {
  const mandate = db.get('SELECT * FROM mandates WHERE id = ?', mandateId);
  if (!mandate) throw new HttpError(404, 'not_found', 'Mandate not found');
  if (!['pending', 'active', 'paused'].includes(mandate.status)) throw conflict('mandate_not_cancellable', `Mandate is already ${mandate.status}`);
  return db.tx(() => {
    const newStatus = provider ? 'revoked' : 'cancelled';
    db.run('UPDATE mandates SET status = ?, cancelled_at = ?, cancel_reason = ?, revoked_by = ?, updated_at = ? WHERE id = ?',
      newStatus, nowIso, reason || 'cancelled_by_operator', provider ? 'provider' : (actorRole === 'owner' ? 'owner' : 'operator'), nowIso, mandateId);
    db.run("UPDATE collection_attempts SET status = 'cancelled', completed_at = ? WHERE mandate_id = ? AND status IN ('scheduled','pending')", nowIso, mandateId);
    db.run(`UPDATE provider_state SET state_json = ?, updated_at = ? WHERE provider_ref = ?`,
      JSON.stringify({ status: 'cancelled' }), nowIso, mandate.provider_ref);
    // AutoPay preference no longer usable -> manual fallback. Existing paid period continues.
    db.run("UPDATE payment_preferences SET mode = 'manual', updated_by = ?, updated_at = ? WHERE restaurant_id = ?", actorId, nowIso, mandate.restaurant_id);
    mandateEvent(db, mandateId, `mandate.${newStatus}`, { reason }, 'operator', actorId, nowIso);
    audit(db, { actorId, actorRole, restaurantId: mandate.restaurant_id, action: 'autopay.mandate_cancelled', resourceType: 'mandate', resourceId: mandateId, reason, now: nowIso });
    return db.get('SELECT * FROM mandates WHERE id = ?', mandateId);
  });
}

export function scheduleCollection(db, { invoice, nowIso, env, createdBy = null }) {
  const preference = db.get('SELECT * FROM payment_preferences WHERE restaurant_id = ?', invoice.restaurant_id);
  if (!preference || preference.mode !== 'autopay') return { scheduled: false, reason: 'manual_mode' };
  const mandate = db.get("SELECT * FROM mandates WHERE restaurant_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1", invoice.restaurant_id);
  if (!mandate) return { scheduled: false, reason: 'no_active_mandate' };
  // Terms must match the accepted mandate (amount, interval, plan/price version).
  const subscription = db.get('SELECT * FROM subscriptions WHERE restaurant_id = ?', invoice.restaurant_id);
  const interval = subscription?.billing_cycle_months || 1;
  if (
    invoice.total_paise > mandate.max_amount_paise ||
    interval !== mandate.interval_months ||
    invoice.price_version_id !== mandate.plan_version_id
  ) {
    mandateEvent(db, mandate.id, 'mandate.reauthorization_required', {
      invoice_id: invoice.id, invoice_amount_paise: invoice.total_paise, accepted_amount_paise: mandate.max_amount_paise,
      invoice_interval_months: interval, accepted_interval_months: mandate.interval_months
    }, 'system', null, nowIso);
    db.run("UPDATE invoices SET notes = COALESCE(notes, '') || ? WHERE id = ?", ` [autopay reauthorization required ${nowIso}]`, invoice.id);
    return { scheduled: false, reason: 'reauthorization_required', mandate_id: mandate.id };
  }
  const existing = db.get("SELECT * FROM collection_attempts WHERE invoice_id = ? AND status IN ('scheduled','pending','success')", invoice.id);
  if (existing) return { scheduled: false, reason: 'already_scheduled', attempt: existing };
  const attemptNo = db.get('SELECT COUNT(*) AS c FROM collection_attempts WHERE invoice_id = ?', invoice.id).c + 1;
  const id = newId('col_');
  const providerPaymentId = `pay_${mandate.provider.split('-')[0]}_${crypto.randomBytes(8).toString('hex')}`;
  db.run(
    `INSERT INTO collection_attempts (id, invoice_id, mandate_id, restaurant_id, amount_paise, status, provider_payment_id, idempotency_key, scheduled_for, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
    id, invoice.id, mandate.id, invoice.restaurant_id, invoice.total_paise, providerPaymentId, `att:${invoice.id}:${mandate.id}:${attemptNo}`, nowIso, nowIso
  );
  db.run('UPDATE invoices SET autopay_collection_id = ? WHERE id = ?', id, invoice.id);
  db.run('INSERT INTO provider_state (provider_ref, kind, state_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(provider_ref) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at',
    providerPaymentId, 'payment', JSON.stringify({ status: 'pending', invoice_id: invoice.id, mandate_ref: mandate.provider_ref, amount_paise: invoice.total_paise }), nowIso);
  mandateEvent(db, mandate.id, 'collection.scheduled', { invoice_id: invoice.id, amount_paise: invoice.total_paise, provider_payment_id: providerPaymentId }, 'system', createdBy, nowIso);
  return { scheduled: true, attempt: db.get('SELECT * FROM collection_attempts WHERE id = ?', id) };
}

export function scheduleForSubscription(db, subscriptionId, { nowIso, env, createdBy = null }) {
  const sub = db.get('SELECT * FROM subscriptions WHERE id = ?', subscriptionId);
  if (!sub || sub.status !== 'active') return { scheduled: false, reason: 'subscription_not_active' };
  const invRes = ensurePeriodInvoice(db, sub, { createdBy, nowIso });
  if (!invRes.invoice) return { scheduled: false, reason: 'no_open_invoice', invoice: null };
  const res = scheduleCollection(db, { invoice: invRes.invoice, nowIso, env, createdBy });
  return { ...res, invoice: invRes.invoice };
}

function recordWebhookEvent(db, { provider, eventId, eventType, payload, status, outcome, nowIso, existing = false }) {
  const payloadJson = JSON.stringify(payload);
  if (existing) {
    const row = db.get('SELECT * FROM webhook_events WHERE provider = ? AND event_id = ?', provider, eventId);
    db.run('UPDATE webhook_events SET status = ?, outcome = ?, processed_at = ? WHERE id = ?', status, JSON.stringify(outcome), nowIso, row.id);
    return row.id;
  }
  const id = newId('whk_');
  db.run(
    `INSERT INTO webhook_events (id, provider, event_id, event_type, payload_hash, payload_json, status, outcome, received_at, processed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, provider, eventId, eventType, sha256(payloadJson), payloadJson, status, outcome ? JSON.stringify(outcome) : null, nowIso, nowIso
  );
  return id;
}

export function processAutopayWebhook(db, { provider, rawBody, signature, nowIso, env }) {
  const secret = getAutopaySecret(db, env, nowIso);
  const expected = signAutopayPayload(secret, rawBody);
  if (!signature || !timingSafeEqualHex(String(signature).replace(/^sha256=/, ''), expected)) {
    throw new HttpError(401, 'invalid_signature', 'Webhook signature verification failed');
  }
  let payload;
  try { payload = JSON.parse(rawBody); } catch { throw bad('Webhook payload must be valid JSON'); }
  const eventId = payload.event_id;
  const eventType = payload.event_type;
  if (typeof eventId !== 'string' || !eventId || typeof eventType !== 'string') throw bad('Webhook requires event_id and event_type');
  const existing = db.get('SELECT * FROM webhook_events WHERE provider = ? AND event_id = ?', provider, eventId);
  if (existing) {
    return { status: 'duplicate', outcome: parseJson(existing.outcome, null), event_id: eventId };
  }
  return db.tx(() => {
    const data = payload.data || {};
    let outcome = { handled: true };
    let status = 'processed';

    if (eventType === 'payment.success' || eventType === 'payment.failed') {
      const providerPaymentId = data.provider_payment_id;
      const attempt = providerPaymentId
        ? db.get('SELECT * FROM collection_attempts WHERE provider_payment_id = ?', providerPaymentId)
        : (data.invoice_id ? db.get("SELECT * FROM collection_attempts WHERE invoice_id = ? ORDER BY created_at DESC LIMIT 1", data.invoice_id) : null);
      if (!attempt) {
        // Late / unknown event: store for reconciliation; never mutate ledger blindly.
        if (providerPaymentId) {
          db.run('INSERT INTO provider_state (provider_ref, kind, state_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(provider_ref) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at',
            providerPaymentId, 'payment', JSON.stringify(data), nowIso);
        }
        outcome = { handled: false, reason: 'reconciliation_required' };
        recordWebhookEvent(db, { provider, eventId, eventType, payload, status: 'deferred', outcome, nowIso });
        return { status: 'deferred', outcome, event_id: eventId };
      }
      const invoice = db.get('SELECT * FROM invoices WHERE id = ?', attempt.invoice_id);
      const mandate = db.get('SELECT * FROM mandates WHERE id = ?', attempt.mandate_id);
      const amount = Number(data.amount_paise);
      if (eventType === 'payment.success') {
        if (!Number.isInteger(amount) || amount <= 0) { outcome = { handled: false, reason: 'invalid_amount' }; status = 'ignored'; }
        else if (data.currency && data.currency !== 'INR') { outcome = { handled: false, reason: 'currency_mismatch' }; status = 'ignored'; }
        else if (attempt.status === 'success') { return { status: 'duplicate', outcome: { handled: true, duplicate: true }, event_id: eventId }; }
        else if (invoice.status === 'void' || invoiceTotals(db, invoice.id).balance_paise <= 0) {
          // Late success against a settled/void invoice: record externally collected funds for manual refund review, do not change subscription.
          db.run("UPDATE collection_attempts SET status = 'success', completed_at = ? WHERE id = ?", nowIso, attempt.id);
          mandateEvent(db, mandate.id, 'payment.late_success_refund_review', { invoice_id: invoice.id, provider_payment_id: attempt.provider_payment_id, amount_paise: amount }, 'provider', null, nowIso);
          audit(db, { actorId: null, actorRole: 'system', restaurantId: invoice.restaurant_id, action: 'autopay.late_success_refund_review', resourceType: 'invoice', resourceId: invoice.id, newValue: { provider_payment_id: attempt.provider_payment_id, amount_paise: amount }, now: nowIso });
          outcome = { handled: true, refund_review: true };
        } else {
          if (amount !== attempt.amount_paise) { outcome = { handled: false, reason: 'amount_mismatch' }; status = 'ignored'; }
          else {
            db.run("UPDATE collection_attempts SET status = 'success', completed_at = ? WHERE id = ?", nowIso, attempt.id);
            try {
              applyPayment(db, {
                invoiceId: invoice.id, amountPaise: amount, method: 'autopay', reference: attempt.provider_payment_id,
                idempotencyKey: `autopay:${attempt.provider_payment_id}`, recordedBy: null, nowIso, actorRole: 'system', source: 'autopay'
              });
            } catch (err) {
              if (!(err.code === 'invoice_already_paid')) throw err;
            }
            db.run('INSERT INTO provider_state (provider_ref, kind, state_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(provider_ref) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at',
              attempt.provider_payment_id, 'payment', JSON.stringify({ status: 'success', invoice_id: invoice.id, amount_paise: amount }), nowIso);
            mandateEvent(db, mandate.id, 'payment.success', { invoice_id: invoice.id, provider_payment_id: attempt.provider_payment_id, amount_paise: amount }, 'provider', null, nowIso);
            outcome = { handled: true, invoice_id: invoice.id, paid: true };
          }
        }
      } else {
        db.run("UPDATE collection_attempts SET status = 'failed', failure_reason = ?, completed_at = ? WHERE id = ?", String(data.reason || 'provider_failed').slice(0, 200), nowIso, attempt.id);
        if (invoice.status !== 'paid') db.run("UPDATE invoices SET status = 'failed' WHERE id = ?", invoice.id);
        if (invoice.subscription_id) {
          db.run("UPDATE subscriptions SET price_status = 'failed', updated_at = ? WHERE id = ?", nowIso, invoice.subscription_id);
        }
        db.run('INSERT INTO provider_state (provider_ref, kind, state_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(provider_ref) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at',
          attempt.provider_payment_id, 'payment', JSON.stringify({ status: 'failed', invoice_id: invoice.id, reason: data.reason || 'provider_failed' }), nowIso);
        mandateEvent(db, mandate.id, 'payment.failed', { invoice_id: invoice.id, provider_payment_id: attempt.provider_payment_id, reason: data.reason || 'provider_failed' }, 'provider', null, nowIso);
        audit(db, { actorId: null, actorRole: 'system', restaurantId: invoice.restaurant_id, action: 'autopay.payment_failed', resourceType: 'invoice', resourceId: invoice.id, reason: data.reason || 'provider_failed', now: nowIso });
        outcome = { handled: true, paid: false };
      }
    } else if (eventType.startsWith('mandate.')) {
      const ref = data.mandate_ref || data.provider_ref;
      const mandate = ref ? db.get('SELECT * FROM mandates WHERE provider_ref = ?', ref) : null;
      if (!mandate) {
        status = 'deferred';
        outcome = { handled: false, reason: 'reconciliation_required' };
      } else if (eventType === 'mandate.activated') {
        if (mandate.status === 'pending') {
          db.run("UPDATE mandates SET status = 'active', authorized_at = ?, activated_at = ?, updated_at = ? WHERE id = ?", nowIso, nowIso, nowIso, mandate.id);
          mandateEvent(db, mandate.id, 'mandate.activated', data, 'provider', null, nowIso);
          db.run("INSERT INTO payment_preferences (restaurant_id, mode, updated_by, updated_at) VALUES (?, 'autopay', NULL, ?) ON CONFLICT(restaurant_id) DO UPDATE SET mode = 'autopay', updated_at = excluded.updated_at", mandate.restaurant_id, nowIso);
          outcome = { handled: true, mandate_status: 'active' };
        } else outcome = { handled: true, ignored: `mandate_${mandate.status}` };
      } else if (eventType === 'mandate.cancelled' || eventType === 'mandate.revoked' || eventType === 'mandate.expired') {
        if (['pending', 'active', 'paused'].includes(mandate.status)) {
          cancelMandate(db, { mandateId: mandate.id, reason: `provider_${eventType.split('.')[1]}`, actorId: null, actorRole: 'system', nowIso, provider: eventType !== 'mandate.cancelled' });
          db.run("UPDATE mandates SET revoked_by = 'provider' WHERE id = ?", mandate.id);
          outcome = { handled: true, mandate_status: eventType };
        } else outcome = { handled: true, ignored: `mandate_${mandate.status}` };
      } else {
        outcome = { handled: true, ignored: 'unhandled_mandate_event' };
      }
    } else {
      status = 'ignored';
      outcome = { handled: false, reason: 'unknown_event_type' };
    }

    recordWebhookEvent(db, { provider, eventId, eventType, payload, status, outcome, nowIso });
    return { status: status === 'processed' ? 'processed' : status, outcome, event_id: eventId };
  });
}

export function sandboxProviderAction(db, { action, provider_payment_id, mandate_ref, nowIso, env }) {
  const provider = providerName(env);
  if (action === 'collect_success' || action === 'collect_fail') {
    const attempt = db.get('SELECT * FROM collection_attempts WHERE provider_payment_id = ?', provider_payment_id);
    if (!attempt) throw new HttpError(404, 'not_found', 'Collection attempt not found');
    if (attempt.status !== 'pending' && attempt.status !== 'scheduled') throw conflict('attempt_not_pending', `Collection attempt is already ${attempt.status}`);
    const mandate = db.get('SELECT * FROM mandates WHERE id = ?', attempt.mandate_id);
    const eventType = action === 'collect_success' ? 'payment.success' : 'payment.failed';
    const event = {
      event_id: `sbx_${crypto.randomUUID()}`,
      event_type: eventType,
      created_at: nowIso,
      data: {
        provider_payment_id: attempt.provider_payment_id,
        invoice_id: attempt.invoice_id,
        mandate_ref: mandate?.provider_ref || null,
        amount_paise: attempt.amount_paise,
        currency: 'INR',
        reason: action === 'collect_fail' ? 'insufficient_funds' : undefined
      }
    };
    const raw = JSON.stringify(event);
    const secret = getAutopaySecret(db, env, nowIso);
    const result = processAutopayWebhook(db, { provider, rawBody: raw, signature: signAutopayPayload(secret, raw), nowIso, env });
    return { action, event, result };
  }
  if (action === 'revoke' || action === 'expire' || action === 'cancel_by_provider') {
    const mandate = db.get('SELECT * FROM mandates WHERE provider_ref = ?', mandate_ref);
    if (!mandate) throw new HttpError(404, 'not_found', 'Mandate not found');
    if (!['pending', 'active'].includes(mandate.status)) throw conflict('mandate_not_actionable', `Mandate is ${mandate.status}`);
    const eventType = action === 'expire' ? 'mandate.expired' : 'mandate.revoked';
    const event = { event_id: `sbx_${crypto.randomUUID()}`, event_type: eventType, created_at: nowIso, data: { mandate_ref } };
    const raw = JSON.stringify(event);
    const secret = getAutopaySecret(db, env, nowIso);
    const result = processAutopayWebhook(db, { provider, rawBody: raw, signature: signAutopayPayload(secret, raw), nowIso, env });
    return { action, event, result };
  }
  throw bad('Unsupported sandbox action');
}

export function syncMandateFromProvider(db, { mandateId, nowIso, env }) {
  const mandate = db.get('SELECT * FROM mandates WHERE id = ?', mandateId);
  if (!mandate) throw new HttpError(404, 'not_found', 'Mandate not found');
  const state = parseJson(db.get('SELECT state_json FROM provider_state WHERE provider_ref = ?', mandate.provider_ref)?.state_json, null);
  const events = [];
  if (state && (state.status === 'cancelled' || state.status === 'declined') && ['pending', 'active'].includes(mandate.status)) {
    if (state.status === 'cancelled') {
      cancelMandate(db, { mandateId, reason: 'provider_revoked_reconciled', actorId: null, actorRole: 'system', nowIso, provider: true });
      events.push('mandate_revoked');
    } else {
      db.run("UPDATE mandates SET status = 'declined', cancelled_at = ?, cancel_reason = 'provider_declined', updated_at = ? WHERE id = ?", nowIso, nowIso, mandateId);
      events.push('mandate_declined');
    }
  }
  // Reconcile any pending attempt whose provider state is final
  const pending = db.all("SELECT * FROM collection_attempts WHERE mandate_id = ? AND status = 'pending'", mandateId);
  for (const attempt of pending) {
    const pstate = parseJson(db.get('SELECT state_json FROM provider_state WHERE provider_ref = ?', attempt.provider_payment_id)?.state_json, null);
    if (pstate && (pstate.status === 'success' || pstate.status === 'failed')) {
      const eventType = pstate.status === 'success' ? 'payment.success' : 'payment.failed';
      const event = {
        event_id: `reconcile_${crypto.randomUUID()}`,
        event_type: eventType,
        created_at: nowIso,
        data: { provider_payment_id: attempt.provider_payment_id, invoice_id: attempt.invoice_id, mandate_ref: mandate.provider_ref, amount_paise: attempt.amount_paise, currency: 'INR', reason: pstate.reason }
      };
      const raw = JSON.stringify(event);
      const secret = getAutopaySecret(db, env, nowIso);
      processAutopayWebhook(db, { provider: providerName(env), rawBody: raw, signature: signAutopayPayload(secret, raw), nowIso, env });
      events.push(`payment_${pstate.status}`);
    }
  }
  mandateEvent(db, mandateId, 'mandate.provider_query', { provider_state: state?.status || 'unknown', events }, 'operator', null, nowIso);
  return { mandate: db.get('SELECT * FROM mandates WHERE id = ?', mandateId), provider_state: state?.status || 'unknown', reconciled: events };
}
