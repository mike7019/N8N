import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import pkg from 'pg';
import swaggerUi from 'swagger-ui-express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const { Pool } = pkg;

const app = express();
const port = process.env.PORT || 4000;
const N8N_WEBHOOK_URL =
  process.env.N8N_WEBHOOK_URL || 'http://localhost:5678/webhook/leads';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const openapiDocument = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'openapi.json'), 'utf8')
);

// =====================
// MIDDLEWARE
// =====================
app.use(cors());
app.use(express.json());

// Swagger
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openapiDocument));
app.get('/openapi.json', (req, res) => res.json(openapiDocument));

// =====================
// DATABASE
// =====================
const pool = new Pool({
  host: process.env.PGHOST || 'db',
  port: process.env.PGPORT || 5433,
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || 'postgres',
  database: process.env.PGDATABASE || 'marketing_leads',
});

// =====================
// INIT DB (estructura PRO)
// =====================
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS leads (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT,
      company TEXT,
      message TEXT,
      source TEXT,
      type TEXT DEFAULT 'NORMAL',
      status TEXT DEFAULT 'new',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      response_at TIMESTAMPTZ,
      converted BOOLEAN DEFAULT FALSE
    );
  `);

  // Add type column if it doesn't exist (migration for existing tables)
  await pool.query(`
    ALTER TABLE leads ADD COLUMN IF NOT EXISTS type TEXT DEFAULT 'NORMAL';
  `);

  // Índice para performance
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_leads_created_at 
    ON leads(created_at DESC);
  `);
}

// =====================
// HELPERS (CLAVE)
// =====================

// Normaliza fechas SIEMPRE a ISO UTC
function normalizeLead(lead) {
  return {
    ...lead,
    created_at: lead.created_at
      ? new Date(lead.created_at).toISOString()
      : null,
    response_at: lead.response_at
      ? new Date(lead.response_at).toISOString()
      : null,
  };
}

function buildWebhookPayload(lead) {
  return {
    id: lead.id,
    name: lead.name,
    email: lead.email,
    phone: lead.phone,
    company: lead.company,
    message: lead.message,
    source: lead.source,
    type: lead.type,
    status: lead.status,
    converted: lead.converted,
    created_at: lead.created_at,
    response_at: lead.response_at,
  };
}

async function sendLeadToWebhook(lead) {
  try {
    const response = await fetch(N8N_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(lead),
    });

    if (!response.ok) {
      console.error('n8n webhook error:', response.status);
    }
  } catch (err) {
    console.error('Webhook failed:', err);
  }
}

app.get('/api/leads/stats', async (req, res) => {
  try {
    const [totals, byStatus, byType, bySource] = await Promise.all([
      pool.query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE converted = TRUE) AS converted FROM leads`),
      pool.query(`SELECT status, COUNT(*) AS count FROM leads GROUP BY status ORDER BY count DESC`),
      pool.query(`SELECT type, COUNT(*) AS count FROM leads GROUP BY type ORDER BY count DESC`),
      pool.query(`SELECT source, COUNT(*) AS count FROM leads GROUP BY source ORDER BY count DESC`),
    ]);

    const total = parseInt(totals.rows[0].total, 10);
    const convertedCount = parseInt(totals.rows[0].converted, 10);

    res.json({
      total,
      conversionRate: total > 0 ? Math.round((convertedCount / total) * 100) : 0,
      byStatus: byStatus.rows.map(r => ({ label: r.status, count: parseInt(r.count, 10) })),
      byType: byType.rows.map(r => ({ label: r.type || 'NORMAL', count: parseInt(r.count, 10) })),
      bySource: bySource.rows.map(r => ({ label: r.source || 'unknown', count: parseInt(r.count, 10) })),
    });
  } catch (err) {
    console.error('Stats error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// CREATE LEAD
app.post('/api/leads', async (req, res) => {
  const { name, email, phone, company, message, source, type } = req.body;

  if (!name || !email) {
    return res.status(400).json({ error: 'Name and email are required' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO leads (name, email, phone, company, message, source, type)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        name,
        email,
        phone || null,
        company || null,
        message || null,
        source || null,
        type || 'NORMAL',
      ]
    );

    const savedLead = normalizeLead(result.rows[0]);

    // Enviar a n8n (async, no bloquea)
    const webhookPayload = buildWebhookPayload(savedLead);
    sendLeadToWebhook(webhookPayload).catch(console.error);

    res.status(201).json(savedLead);
  } catch (err) {
    console.error('Insert error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET LEADS
app.get('/api/leads', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT * FROM leads ORDER BY created_at DESC LIMIT 100`
    );

    const leads = result.rows.map(normalizeLead);

    res.json(leads);
  } catch (err) {
    console.error('Fetch error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// UPDATE STATUS (ej: cuando n8n responde)
app.patch('/api/leads/:id/status', async (req, res) => {
  const { id } = req.params;
  const { status, converted } = req.body;

  try {
    const result = await pool.query(
      `UPDATE leads
       SET status = $1,
           converted = COALESCE($2, converted),
           response_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [status, converted, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    const updated = normalizeLead(result.rows[0]);

    res.json(updated);
  } catch (err) {
    console.error('Update error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// HEALTH
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// =====================
// START SERVER
// =====================
initDb()
  .then(() => {
    app.listen(port, () => {
      console.log(`🚀 Backend running on port ${port}`);
    });
  })
  .catch((err) => {
    console.error('DB init failed:', err);
    process.exit(1);
  });