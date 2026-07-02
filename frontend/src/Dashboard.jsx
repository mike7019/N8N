import React, { useEffect, useState, useCallback, useRef } from 'react';

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:4000';

// --- data cleaning -----------------------------------------------------------

const VALID_TYPES   = new Set(['HOT', 'NORMAL']);
const VALID_SOURCES = new Set(['website', 'facebook', 'instagram', 'linkedin',
                               'twitter', 'referral', 'email', 'organic',
                               'google', 'other']);
const RE_TIMESTAMP  = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
const RE_LONG_TEXT  = /\s{2,}|\w+\s+\w+\s+\w+\s+\w+/;

function _isTimestamp(v) { return typeof v === 'string' && RE_TIMESTAMP.test(v.trim()); }
function _isLongText(v)  { return typeof v === 'string' && v.trim().length > 25 && RE_LONG_TEXT.test(v); }
function _toISO(v)       { if (!v) return null; try { const d = new Date(v); return isNaN(d) ? null : d.toISOString(); } catch (e) { return null; } }

function repairRow(raw, idx, log) {
  const fixes = [];
  let { id, name, email, phone, company, message, source, created_at, type,
        status, response_at, converted, ...extra } = raw;

  if (_isTimestamp(type) && !_isTimestamp(created_at)) {
    fixes.push(`Row ${idx}: "type" had timestamp -> moved to created_at`);
    created_at = type; type = undefined;
  }
  if (_isLongText(source) && (!message || message === '')) {
    fixes.push(`Row ${idx}: "source" had long text -> moved to message`);
    message = source; source = undefined;
  }
  if (VALID_TYPES.has(String(created_at || '').toUpperCase()) && !VALID_TYPES.has(String(type || '').toUpperCase())) {
    fixes.push(`Row ${idx}: "created_at" had type keyword -> moved to type`);
    type = String(created_at).toUpperCase(); created_at = undefined;
  }
  if (VALID_SOURCES.has(String(status || '').toLowerCase()) && !VALID_SOURCES.has(String(source || '').toLowerCase())) {
    fixes.push(`Row ${idx}: "status" had source keyword -> moved to source`);
    source = String(status).toLowerCase(); status = undefined;
  }

  const typeNorm = typeof type === 'string' ? type.trim().toUpperCase() : null;
  type   = VALID_TYPES.has(typeNorm)  ? typeNorm  : 'NORMAL';
  const srcNorm  = typeof source === 'string' ? source.trim().toLowerCase() : null;
  source = VALID_SOURCES.has(srcNorm) ? srcNorm   : (srcNorm || 'unknown');

  const createdISO  = _toISO(created_at);
  const responseISO = _toISO(response_at);

  let response_time_seconds = null;
  if (createdISO && responseISO)
    response_time_seconds = Math.round((new Date(responseISO) - new Date(createdISO)) / 1000);

  if (fixes.length) log.push(...fixes);

  return {
    cleaned: {
      id, name, email,
      phone:    phone    != null ? phone    : null,
      company:  company  != null ? company  : null,
      message:  message  != null ? message  : null,
      source,
      created_at:  createdISO,
      type,
      status:      status  != null ? status  : null,
      response_at: responseISO,
      converted:   converted === 'TRUE' || converted === 'true' || converted === true,
      response_time_seconds,
      is_valid_type:      VALID_TYPES.has(type),
      is_valid_source:    VALID_SOURCES.has(source),
      is_valid_timestamp: Boolean(createdISO),
      ...extra,
    },
    fixed: fixes.length > 0,
  };
}

function cleanLeads(rows) {
  const log = []; let fixedCount = 0;
  const data = rows.map((row, i) => {
    const { cleaned, fixed } = repairRow(row, i + 1, log);
    if (fixed) fixedCount++;
    return cleaned;
  });
  return {
    data,
    report: {
      total: rows.length,
      fixed: fixedCount,
      invalidTypes:      data.filter(r => !r.is_valid_type).length,
      invalidSources:    data.filter(r => !r.is_valid_source).length,
      invalidTimestamps: data.filter(r => !r.is_valid_timestamp).length,
      fixLog: log,
    },
  };
}

// --- file parsing helpers -----------------------------------------------------

function parseDelimited(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const headers = lines[0].split(delimiter).map((h) => h.trim().toLowerCase());
  return lines.slice(1).map((line) => {
    const values = line.split(delimiter);
    return Object.fromEntries(headers.map((h, i) => [h, (values[i] || '').trim()]));
  });
}

function computeStats(rows) {
  const total = rows.length;
  const convertedCount = rows.filter((r) => r.converted === true).length;
  const groupBy = (field) => {
    const map = {};
    rows.forEach((r) => { const k = String(r[field] || 'unknown'); map[k] = (map[k] || 0) + 1; });
    return Object.entries(map).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
  };
  return {
    total,
    conversionRate: total > 0 ? Math.round((convertedCount / total) * 100) : 0,
    byStatus: groupBy('status'),
    byType:   groupBy('type'),
    bySource: groupBy('source'),
  };
}

// --- sub-components -----------------------------------------------------------

function KpiCard({ label, value, sub, accent }) {
  return (
    <div className={`kpi-card${accent ? ' kpi-card--accent' : ''}`}>
      <span className="kpi-value">{value}</span>
      <span className="kpi-label">{label}</span>
      {sub && <span className="kpi-sub">{sub}</span>}
    </div>
  );
}

function BarChart({ data, colorFn }) {
  const max = Math.max(...data.map((d) => d.count), 1);
  return (
    <div className="bar-chart">
      {data.map((d) => (
        <div key={d.label} className="bar-row">
          <span className="bar-label">{d.label}</span>
          <div className="bar-track">
            <div
              className="bar-fill"
              style={{
                width: `${(d.count / max) * 100}%`,
                background: colorFn ? colorFn(d.label) : '#6366f1',
              }}
            />
          </div>
          <span className="bar-count">{d.count}</span>
        </div>
      ))}
    </div>
  );
}

const STATUS_COLOR = { new: '#6366f1', contacted: '#f59e0b', converted: '#10b981' };
const TYPE_COLOR   = { HOT: '#ef4444', NORMAL: '#6366f1' };

function statusBadge(status) {
  return (
    <span className="badge" style={{ background: STATUS_COLOR[status] || '#94a3b8' }}>
      {status}
    </span>
  );
}

function typeBadge(type) {
  return (
    <span className="badge" style={{ background: TYPE_COLOR[type] || '#6366f1' }}>
      {type || 'NORMAL'}
    </span>
  );
}

// --- file drop zone -----------------------------------------------------------

function FileDropZone({ onParsed }) {
  const inputRef  = useRef(null);
  const [dragging,    setDragging]    = useState(false);
  const [fileName,    setFileName]    = useState('');
  const [parseError,  setParseError]  = useState('');

  const handleFile = (file) => {
    if (!file) return;
    setParseError('');
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['csv', 'tsv', 'txt', 'json'].includes(ext)) {
      setParseError('Only .csv, .tsv, .txt or .json files are supported.');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        let rows;
        if (ext === 'json') {
          rows = JSON.parse(e.target.result);
          if (!Array.isArray(rows)) throw new Error('JSON must be an array of objects.');
        } else {
          rows = parseDelimited(e.target.result);
        }
        if (rows.length === 0) throw new Error('No rows found in file.');
        const { data, report } = cleanLeads(rows);
        setFileName(file.name);
        onParsed(data, report);
      } catch (err) {
        setParseError(err.message || 'Could not parse file.');
      }
    };
    reader.readAsText(file);
  };

  const onDrop = (e) => {
    e.preventDefault(); setDragging(false);
    handleFile(e.dataTransfer.files[0]);
  };

  return (
    <div
      className={`drop-zone${dragging ? ' drop-zone--active' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      onClick={() => inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".csv,.tsv,.txt,.json"
        style={{ display: 'none' }}
        onChange={(e) => handleFile(e.target.files[0])}
      />
      <span className="drop-icon">📂</span>
      {fileName ? (
        <p className="drop-text"><strong>{fileName}</strong> loaded</p>
      ) : (
        <p className="drop-text">Drop a CSV / TSV / JSON file here, or <u>click to browse</u></p>
      )}
      <p className="drop-hint">Columns: id, name, email, phone, company, message, source, created_at, type, status, response_at, converted</p>
      {parseError && <p className="drop-error">{parseError}</p>}
    </div>
  );
}

function CleanReport({ report, onDismiss }) {
  if (!report) return null;
  return (
    <div className="clean-report">
      <div className="clean-report-header">
        <strong>Data cleaning report</strong>
        <button className="clean-report-close" onClick={onDismiss}>✕</button>
      </div>
      <div className="clean-report-stats">
        <span>Total: <b>{report.total}</b></span>
        <span>Fixed: <b>{report.fixed}</b></span>
        <span>Invalid types: <b>{report.invalidTypes}</b></span>
        <span>Invalid sources: <b>{report.invalidSources}</b></span>
        <span>Invalid timestamps: <b>{report.invalidTimestamps}</b></span>
      </div>
      {report.fixLog.length > 0 && (
        <details className="clean-report-log">
          <summary>View fix log ({report.fixLog.length} entries)</summary>
          <ul>
            {report.fixLog.map((l, i) => <li key={i}>{l}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

// --- main component ----------------------------------------------------------

export default function Dashboard() {
  const [dataSource, setDataSource] = useState('api');
  const [stats,      setStats]      = useState(null);
  const [leads,      setLeads]      = useState([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState('');
  const [cleanReport, setCleanReport] = useState(null);

  const fetchApi = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [statsRes, leadsRes] = await Promise.all([
        fetch(`${API_BASE}/api/leads/stats`),
        fetch(`${API_BASE}/api/leads`),
      ]);
      if (!statsRes.ok || !leadsRes.ok) throw new Error('Failed to load data');
      const [statsData, leadsData] = await Promise.all([
        statsRes.json(),
        leadsRes.json(),
      ]);
      setStats(statsData);
      setLeads(leadsData);
    } catch (err) {
      setError(err.message || 'Error loading dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (dataSource === 'api') { setCleanReport(null); fetchApi(); }
    else { setLoading(false); setStats(null); setLeads([]); }
  }, [dataSource, fetchApi]);

  const handleFileParsed = (rows, report) => {
    setStats(computeStats(rows));
    setLeads(rows);
    setCleanReport(report);
    setError('');
  };

  const hotCount = stats?.byType?.find((t) => t.label === 'HOT')?.count ?? 0;
  const hotRate  = stats?.total > 0 ? Math.round((hotCount / stats.total) * 100) : 0;

  return (
    <div className="dashboard">
      {/* Header */}
      <div className="dash-header">
        <h2>Leads Dashboard</h2>
        <div className="dash-header-actions">
          <div className="source-toggle">
            <button
              className={`source-btn${dataSource === 'api' ? ' active' : ''}`}
              onClick={() => setDataSource('api')}
            >
              Live Data
            </button>
            <button
              className={`source-btn${dataSource === 'file' ? ' active' : ''}`}
              onClick={() => setDataSource('file')}
            >
              Upload File
            </button>
          </div>
          {dataSource === 'api' && (
            <button className="btn-refresh" onClick={fetchApi}>Refresh</button>
          )}
        </div>
      </div>

      {/* File drop zone */}
      {dataSource === 'file' && (
        <FileDropZone onParsed={handleFileParsed} />
      )}

      {/* Clean report banner */}
      {cleanReport && (
        <CleanReport report={cleanReport} onDismiss={() => setCleanReport(null)} />
      )}

      {loading && dataSource === 'api' && <div className="dash-loading">Loading dashboard...</div>}
      {error && <div className="dash-error">{error}</div>}

      {stats && (
        <>
          <div className="kpi-row">
            <KpiCard label="Total Leads" value={stats.total} />
            <KpiCard label="Hot Leads" value={hotCount} sub={`${hotRate}% of total`} accent />
            <KpiCard label="Conversion Rate" value={`${stats.conversionRate}%`} />
            <KpiCard
              label="Contacted"
              value={stats.byStatus.find((s) => s.label === 'contacted')?.count ?? 0}
            />
          </div>

          <div className="charts-row">
            <div className="chart-card">
              <h3>By Status</h3>
              <BarChart data={stats.byStatus} colorFn={(l) => STATUS_COLOR[l] || '#94a3b8'} />
            </div>
            <div className="chart-card">
              <h3>By Type</h3>
              <BarChart data={stats.byType} colorFn={(l) => TYPE_COLOR[l] || '#94a3b8'} />
            </div>
            <div className="chart-card">
              <h3>By Source</h3>
              <BarChart data={stats.bySource} />
            </div>
          </div>

          <div className="table-card">
            <h3>Recent Leads</h3>
            <div className="table-scroll">
              <table className="leads-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Name</th>
                    <th>Company</th>
                    <th>Email</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Source</th>
                    <th>Created</th>
                    <th>Resp. time</th>
                    <th>Valid?</th>
                  </tr>
                </thead>
                <tbody>
                  {leads.map((lead, i) => (
                    <tr key={lead.id != null ? lead.id : i}>
                      <td>{lead.id != null ? lead.id : i + 1}</td>
                      <td>{lead.name}</td>
                      <td>{lead.company || '—'}</td>
                      <td className="td-email">{lead.email}</td>
                      <td>{typeBadge(lead.type)}</td>
                      <td>{statusBadge(lead.status)}</td>
                      <td>{lead.source || '—'}</td>
                      <td>{lead.created_at ? new Date(lead.created_at).toLocaleDateString() : '—'}</td>
                      <td>{lead.response_time_seconds != null ? `${lead.response_time_seconds}s` : '—'}</td>
                      <td>
                        {lead.is_valid_type != null ? (
                          <span style={{ color: (lead.is_valid_type && lead.is_valid_source && lead.is_valid_timestamp) ? '#10b981' : '#f97373', fontSize: '0.8rem' }}>
                            {(lead.is_valid_type && lead.is_valid_source && lead.is_valid_timestamp) ? 'OK' : 'Warn'}
                          </span>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                  {leads.length === 0 && (
                    <tr>
                      <td colSpan={10} style={{ textAlign: 'center', color: '#94a3b8' }}>
                        No leads yet
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {dataSource === 'file' && !stats && !error && (
        <p className="dash-loading">Upload a file above to see the dashboard.</p>
      )}
    </div>
  );
}