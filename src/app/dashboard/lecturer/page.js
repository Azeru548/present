'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRequireRole } from '@/lib/useRequireRole';
import {
  subscribeToLecturerSessions,
  subscribeToSessionAttendance,
  closeSession,
  closeExpiredSessions,
} from '@/lib/firestore';
import { isSessionOver, formatWindow, minutesLeft } from '@/lib/session';
import { friendlyError } from '@/lib/errors';
import AttendanceTable from '@/components/AttendanceTable';
import Loading from '@/components/Loading';
import PageHeader from '@/components/PageHeader';
import EmptyState from '@/components/EmptyState';
import SessionRow from '@/components/SessionRow';
import StatusBadge from '@/components/StatusBadge';
import Icon from '@/components/Icon';
import styles from './page.module.css';

export default function LecturerDashboard() {
  const { user, ready } = useRequireRole('lecturer');
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState(null);
  const [attendance, setAttendance] = useState([]);
  const [attLoading, setAttLoading] = useState(false);
  const [attError, setAttError] = useState('');
  const [error, setError] = useState('');
  const sweptRef = useRef(new Set());

  const selectedSession = sessions.find((s) => s.id === selectedId) || null;

  // Live session list. Sessions whose window elapsed are closed once so the
  // badge and the rule state agree; the dedupe set stops a write/snapshot loop.
  useEffect(() => {
    if (!ready) return undefined;
    const unsub = subscribeToLecturerSessions(
      user.uid,
      (data) => {
        setSessions(data);
        setLoading(false);
        const stale = data.filter(
          (s) => s.isActive && isSessionOver(s) && !sweptRef.current.has(s.id)
        );
        if (stale.length) {
          stale.forEach((s) => sweptRef.current.add(s.id));
          closeExpiredSessions(stale).catch(() => {});
        }
      },
      (err) => {
        setError(friendlyError(err, 'Could not load your sessions. Check your connection.'));
        setLoading(false);
      }
    );
    return unsub;
  }, [ready, user]);

  // Live roster for the selected session.
  useEffect(() => {
    if (!selectedId) {
      setAttendance([]);
      return undefined;
    }
    setAttLoading(true);
    setAttError('');
    const unsub = subscribeToSessionAttendance(
      selectedId,
      (rows) => {
        setAttendance(rows);
        setAttLoading(false);
      },
      (err) => {
        setAttError(friendlyError(err, 'Could not load this roster. Check your connection.'));
        setAttLoading(false);
      }
    );
    return unsub;
  }, [selectedId]);

  async function handleClose(sessionId) {
    try {
      await closeSession(sessionId);
    } catch (err) {
      setError(friendlyError(err, 'Could not close this session. Try again.'));
    }
  }

  function exportCsv() {
    const rows = [
      ['#', 'Student Name', 'Email', 'Geo Verified', 'Face Verified', 'Timestamp'],
      ...attendance.map((r, i) => [
        String(i + 1),
        r.studentName || '',
        r.studentEmail || '',
        r.geoVerified ? 'Yes' : 'No',
        r.faceVerified ? 'Yes' : 'No',
        r.timestamp?.toDate?.().toLocaleString() || '',
      ]),
    ];
    const csv = rows
      .map((row) =>
        row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')
      )
      .join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = (selectedSession?.title || 'attendance')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    a.href = url;
    a.download = `attendance-${slug}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  if (!ready || loading) return <Loading />;

  return (
    <div className="container">
      <PageHeader
        title="Lecturer Dashboard"
        sub={sessions.length ? `${sessions.length} session${sessions.length === 1 ? '' : 's'} on record` : undefined}
        actions={[
          <Link key="create" href="/dashboard/lecturer/create-session" className="btn-primary">
            <Icon name="plus" size={16} />
            Create Session
          </Link>,
        ]}
      />

      {error && <p className="error">{error}</p>}

      {sessions.length === 0 ? (
        <EmptyState
          icon="plus"
          title="No sessions yet"
          text="Create your first attendance session and set its geo-radius and window here."
        />
      ) : (
        <div className={styles.grid}>
          <section className={`card animate-rise ${styles.panel}`} aria-label="Your sessions">
            <h2 className="subtitle">Your Sessions</h2>
            <div className={styles.sessionList}>
              {sessions.map((s, i) => {
                const tags = [s.level && `${s.level} Level`, s.department].filter(Boolean);
                const over = isSessionOver(s);
                const ends = formatWindow(s);
                const left = minutesLeft(s);
                return (
                  <SessionRow
                    key={s.id}
                    title={s.title}
                    meta={s.course}
                    tags={tags}
                    note={
                      over
                        ? ends
                          ? `Window closed at ${ends}`
                          : 'Window closed'
                        : left > 0
                          ? `Open · closes ${ends || 'soon'} (${left} min left)`
                          : 'Open'
                    }
                    active={selectedId === s.id}
                    onClick={() => setSelectedId(s.id)}
                    trailing={
                      <StatusBadge tone={over ? 'closed' : 'active'}>
                        {over ? 'Closed' : 'Active'}
                      </StatusBadge>
                    }
                    delay={i * 50}
                  />
                );
              })}
            </div>
          </section>

          <section className={`card animate-rise ${styles.panel}`} style={{ flex: 2 }}>
            <div className={styles.panelHeader}>
              <h2 className="subtitle" style={{ marginBottom: 0 }}>
                {selectedSession
                  ? `Attendance — ${selectedSession.title}`
                  : 'Attendance'}
              </h2>
              {selectedSession && attendance.length > 0 && (
                <button
                  className="btn-ghost"
                  style={{ padding: '8px 14px' }}
                  onClick={exportCsv}
                >
                  <Icon name="download" size={16} />
                  Download CSV
                </button>
              )}
            </div>

            {selectedSession && !isSessionOver(selectedSession) && (
              <button
                className="btn-danger"
                style={{ marginBottom: 12 }}
                onClick={() => handleClose(selectedSession.id)}
              >
                Close Attendance Window
              </button>
            )}

            {selectedSession ? (
              <>
                {attError && <p className="error">{attError}</p>}
                <AttendanceTable records={attendance} loading={attLoading} />
              </>
            ) : (
              <div className={styles.selectHint}>
                <p>Select a session to view its attendance.</p>
                <p className={styles.selectHintSub}>
                  Rows appear here in real time as students verify.
                </p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
