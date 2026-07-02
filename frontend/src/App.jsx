import React, { useState } from 'react';
import Dashboard from './Dashboard';

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:4000';

export default function App() {
  const [tab, setTab] = useState('form');
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    company: '',
    message: '',
    source: 'website',
  });
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setSuccess('');
    setError('');

    try {
      const res = await fetch(`${API_BASE}/api/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Error submitting form');
      }

      setSuccess('Thanks! We will contact you shortly.');
      setForm({ name: '', email: '', phone: '', company: '', message: '', source: 'website' });
    } catch (err) {
      setError(err.message || 'Unexpected error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="page">
      {/* Tab Navigation */}
      <nav className="nav-tabs">
        <button
          className={`nav-tab${tab === 'form' ? ' active' : ''}`}
          onClick={() => setTab('form')}
        >
          Contact Form
        </button>
        <button
          className={`nav-tab${tab === 'dashboard' ? ' active' : ''}`}
          onClick={() => setTab('dashboard')}
        >
          Dashboard
        </button>
      </nav>

      {tab === 'dashboard' ? (
        <Dashboard />
      ) : (
        <>
      <header className="hero">
        <div className="hero-content">
          <h1>Grow your small business with predictable marketing</h1>
          <p>
            We help local and small businesses attract, nurture, and convert more customers with
            data‑driven digital marketing campaigns.
          </p>
          <ul className="hero-bullets">
            <li>Done-for-you lead generation</li>
            <li>Automated follow-up workflows (perfect for n8n)</li>
            <li>Clear reporting, no buzzwords</li>
          </ul>
        </div>
        <div className="hero-form">
          <h2>Request a free strategy call</h2>
          <p className="subtitle">Tell us a bit about your business and we’ll get back within 1 business day.</p>
          <form onSubmit={handleSubmit}>
            <label>
              Name*
              <input
                name="name"
                value={form.name}
                onChange={handleChange}
                required
                placeholder="Your full name"
              />
            </label>
            <label>
              Email*
              <input
                type="email"
                name="email"
                value={form.email}
                onChange={handleChange}
                required
                placeholder="you@example.com"
              />
            </label>
            <label>
              Phone
              <input
                name="phone"
                value={form.phone}
                onChange={handleChange}
                placeholder="Optional, for faster contact"
              />
            </label>
            <label>
              Company
              <input
                name="company"
                value={form.company}
                onChange={handleChange}
                placeholder="Your business name"
              />
            </label>
            <label>
              What do you want to achieve?
              <textarea
                name="message"
                value={form.message}
                onChange={handleChange}
                rows={4}
                placeholder="e.g. Get more local leads, improve conversions, set up automations…"
              />
            </label>
            <input type="hidden" name="source" value={form.source} />

            {success && <p className="status success">{success}</p>}
            {error && <p className="status error">{error}</p>}

            <button type="submit" disabled={submitting}>
              {submitting ? 'Sending…' : 'Request my strategy call'}
            </button>
            <p className="small-note">No spam. We’ll only contact you about this request.</p>
          </form>
        </div>
      </header>

      <section className="section">
        <h2>How we help small businesses win online</h2>
        <div className="grid">
          <div className="card">
            <h3>Lead Generation</h3>
            <p>Campaigns on Google, Meta, and more focused on leads, not likes.</p>
          </div>
          <div className="card">
            <h3>Automation & Nurturing</h3>
            <p>We can plug directly into tools like n8n to automate follow‑ups.</p>
          </div>
          <div className="card">
            <h3>Clear Reporting</h3>
            <p>Simple dashboards so you know what you’re getting for every dollar.</p>
          </div>
        </div>
      </section>

      <footer className="footer">
        <p>© {new Date().getFullYear()} GrowthFlow Marketing. All rights reserved.</p>
      </footer>
        </>
      )}
    </div>
  );
}
