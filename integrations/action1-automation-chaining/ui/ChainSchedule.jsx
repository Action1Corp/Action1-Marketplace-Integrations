import { frequencies, maximumRetryMinutes, minuteFactors, ordinals, weekdays, withRetryMinutes } from '../schedule.mjs';

const scheduled = ['hourly', 'daily', 'weekly', 'monthly'];
const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export default function ChainSchedule({ schedule, onChange }) {
  const frequency = schedule.frequency;
  const recurrence = frequency === 'monthly-weekday' ? 'monthly' : frequency;
  const mode = ['once', 'none'].includes(frequency) ? frequency : 'scheduled';
  const localTimezone = browserTimezone();
  const extraTimezone = schedule.timezone !== localTimezone && schedule.timezone !== 'LOCALTIME';

  function change(values) {
    onChange({ ...schedule, ...values });
  }

  function changeFrequency(value) {
    const next = { ...schedule, frequency: value };
    const retryMinutes = Number(schedule.retryValue) * minuteFactors[schedule.retryUnit];
    const maximum = maximumRetryMinutes(next);
    onChange(retryMinutes === 1440 && maximum > 0 && maximum < retryMinutes
      ? withRetryMinutes(next, maximum) : next);
  }

  return <>
    <h3>Schedule</h3>
    <div className="chain-grid">
      <label className="chain-field">Run<select value={mode}
        onChange={event => changeFrequency(event.target.value === 'scheduled' ? 'daily' : event.target.value)}>
        <option value="once">One-time action</option>
        <option value="scheduled">Scheduled</option>
        <option value="none">Not scheduled</option>
      </select></label>
      {mode === 'scheduled' && <label className="chain-field">Frequency<select value={recurrence}
        onChange={event => changeFrequency(event.target.value)}>
        {scheduled.map(value => <option key={value} value={value}>{frequencies[value]}</option>)}
      </select></label>}
    </div>
    {mode !== 'none' && <>
      {frequency === 'weekly' && <fieldset className="chain-weekdays">
        <legend>Days of the Week</legend>
        <div>{weekdays.map((day, index) => <label key={day}>
          <input type="checkbox" aria-label={weekdayNames[index]} checked={schedule.weekdays.includes(day)}
            onChange={() => change({ weekdays: schedule.weekdays.includes(day)
              ? schedule.weekdays.filter(value => value !== day) : [...schedule.weekdays, day] })} />
          <span>{day}</span>
        </label>)}</div>
      </fieldset>}
      {recurrence === 'monthly' && <div className="chain-grid">
        <label className="chain-field">Repeat On<select value={frequency} onChange={event => changeFrequency(event.target.value)}>
          <option value="monthly">Day of the month</option>
          <option value="monthly-weekday">Weekday of the month</option>
        </select></label>
        {frequency === 'monthly' && <label className="chain-field">Day of the Month<input type="number" min="1" max="31"
          value={schedule.dayOfMonth} onChange={event => change({ dayOfMonth: event.target.value })} /></label>}
        {frequency === 'monthly-weekday' && <div className="chain-grid chain-monthly-weekday">
          <label className="chain-field">Week<select value={schedule.weekOfMonth}
            onChange={event => change({ weekOfMonth: event.target.value })}>
            {ordinals.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
          </select></label>
          <label className="chain-field">Weekday<select value={schedule.weekday}
            onChange={event => change({ weekday: event.target.value })}>
            {weekdays.map((day, index) => <option key={day} value={day}>{weekdayNames[index]}</option>)}
          </select></label>
        </div>}
      </div>}
      <div className="chain-grid">
        {frequency === 'hourly' && <label className="chain-field">Every (Hours)<input type="number" min="1" step="1"
          value={schedule.intervalHours} onChange={event => change({ intervalHours: event.target.value })} /></label>}
        {['once', 'hourly', 'daily'].includes(frequency) && <label className="chain-field">Start Date<input type="date"
          value={schedule.date} onChange={event => change({ date: event.target.value })} /></label>}
        <label className="chain-field">Time<input type="time" value={schedule.time}
          onChange={event => change({ time: event.target.value })} /></label>
        <label className="chain-field">Time Zone<select value={schedule.timezone}
          onChange={event => change({ timezone: event.target.value })}>
          <option value={localTimezone}>Current Timezone ({localTimezone})</option>
          {extraTimezone && <option value={schedule.timezone}>{schedule.timezone}</option>}
          <option value="LOCALTIME">Local Endpoint Time</option>
        </select></label>
      </div>
      <section className="chain-section">
        <h3>Missed Schedule Retry and Maintenance Window</h3>
        <p className="chain-hint">Set how long endpoints have to complete the automation after the scheduled start time.</p>
        <div className="chain-grid">
          <label className="chain-field">Automation Completion Deadline<input type="number" min="1" step="1"
            value={schedule.retryValue} onChange={event => change({ retryValue: event.target.value })} /></label>
          <label className="chain-field">Unit<select value={schedule.retryUnit}
            onChange={event => change({ retryUnit: event.target.value })}>
            {Object.keys(minuteFactors).map(unit => <option key={unit} value={unit}>
              {unit[0].toUpperCase() + unit.slice(1)}
            </option>)}
          </select></label>
        </div>
      </section>
    </>}
  </>;
}
