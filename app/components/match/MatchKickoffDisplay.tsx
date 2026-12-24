import { useMemo } from 'react';
import { useI18n } from '../../lib/i18n/I18nContext';
import {
  formatKickoffDate,
  getViewerLocale,
  getViewerTimezone,
  kickoffDisplayParts,
  SCHEDULE_TZ,
  type scheduleClock,
  timezoneShortLabel,
} from '../../lib/matchKickoffDisplay';

type Props = {
  kickoffUtc: string;
  clock?: ReturnType<typeof scheduleClock>;
  showDate?: boolean;
  /** When true with showDate, date and time stay on one line (no line break). */
  inlineDate?: boolean;
  showLocalReference?: boolean;
  showGmt7Label?: boolean;
  className?: string;
  timeClassName?: string;
  dateClassName?: string;
};

export function MatchKickoffDisplay({
  kickoffUtc,
  clock,
  showDate = false,
  inlineDate = false,
  showLocalReference = true,
  showGmt7Label = false,
  className = '',
  timeClassName = '',
  dateClassName = '',
}: Props) {
  const { mode, t } = useI18n();
  const appLocale = mode === 'en' ? 'en' : 'vi-VN';
  const locale = useMemo(() => clock && !showDate ? appLocale : getViewerLocale(appLocale), [appLocale, clock, showDate]);
  const parts = useMemo(
    () => clock ? clock(kickoffUtc) : kickoffDisplayParts(kickoffUtc, getViewerTimezone(), locale),
    [kickoffUtc, clock, locale],
  );

  return (
    <span className={className}>
      {showDate && (
        <span className={dateClassName}>
          {formatKickoffDate(kickoffUtc, SCHEDULE_TZ, locale)}
          {inlineDate ? ' ' : <br />}
        </span>
      )}
      <span className={timeClassName}>
        {parts.time}
        {showGmt7Label && (
          <span className="text-muted-dim"> {parts.gmt7Label}</span>
        )}
      </span>
      {showLocalReference && parts.showLocalReference && parts.localTime && (
        <span className="text-muted">
          {' '}
          ({t('schedule.localTimeShort').replace('{tz}', parts.localTzLabel ?? '')} {parts.localTime})
        </span>
      )}
    </span>
  );
}

export function ScheduleTimezoneBanner() {
  const { mode, t } = useI18n();
  const appLocale = mode === 'en' ? 'en' : 'vi-VN';
  const locale = useMemo(() => getViewerLocale(appLocale), [appLocale]);
  const viewerTz = useMemo(() => getViewerTimezone(), []);
  const gmt7Label = timezoneShortLabel(SCHEDULE_TZ, locale);
  const inScheduleTz = viewerTz === SCHEDULE_TZ;

  return (
    <p className="rounded-lg border border-border/50 bg-panel2/30 px-3 py-2 text-xs text-muted">
      {t('schedule.timezoneBannerGmt7').replace('{tz}', gmt7Label)}
      {!inScheduleTz && (
        <span className="text-muted-dim">
          {' '}
          · {t('schedule.localReference').replace('{tz}', timezoneShortLabel(viewerTz, locale))}
        </span>
      )}
    </p>
  );
}
