'use client';

import type {
  BrandProductLineDto,
  GeoMarket,
  VisibilityEngineAvailabilityItem,
  VisibilityEngineKey,
  VisibilityScheduleCadence,
  VisibilityScheduleRecord,
  VisibilityScheduleStatus,
} from '@geomix/shared';
import {
  VISIBILITY_SCHEDULE_CADENCES,
  VISIBILITY_SCHEDULE_CADENCE_LABELS,
  VISIBILITY_SCHEDULE_CONSECUTIVE_SKIP_ALERT_THRESHOLD,
  VISIBILITY_SCHEDULE_DEFAULTS,
  VISIBILITY_SCHEDULE_STATUS_LABELS,
  VISIBILITY_SCHEDULE_TIMEZONES,
  VISIBILITY_SCHEDULE_WEEKDAYS,
  formatShanghaiDateTime,
  readProductLineMarketSeedPrompts,
} from '@geomix/shared';
import { Button, Checkbox, Drawer, Radio, Select, Switch } from 'antd';
import type { JSX } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { updateVisibilitySchedule } from '../../lib/visibility';
import { useUxFeedback } from '../crud/ux-feedback';
import { StatusBadge } from '../ui';
import { extractErrorMessage } from './visibility-workspace-helpers';

export type VisibilityScheduleDrawerProps = {
  open: boolean;
  brandId: string;
  market: GeoMarket;
  schedule: VisibilityScheduleRecord | null;
  loading: boolean;
  productLines: readonly BrandProductLineDto[];
  engines: readonly VisibilityEngineAvailabilityItem[];
  readOnly: boolean;
  onClose: () => void;
  onSaved: (saved: VisibilityScheduleRecord) => void;
};

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({
  value: h,
  label: `${String(h).padStart(2, '0')} 时`,
}));

const BASE_MINUTE_VALUES = [0, 15, 30, 45];

export function VisibilityScheduleDrawer({
  open,
  brandId,
  market,
  schedule,
  loading,
  productLines,
  engines,
  readOnly,
  onClose,
  onSaved,
}: VisibilityScheduleDrawerProps): JSX.Element {
  const feedback = useUxFeedback();

  const [enabled, setEnabled] = useState<boolean>(VISIBILITY_SCHEDULE_DEFAULTS.enabled);
  const [cadence, setCadence] = useState<VisibilityScheduleCadence>(
    VISIBILITY_SCHEDULE_DEFAULTS.cadence,
  );
  const [dayOfWeek, setDayOfWeek] = useState<number>(VISIBILITY_SCHEDULE_DEFAULTS.dayOfWeek);
  const [hour, setHour] = useState<number>(VISIBILITY_SCHEDULE_DEFAULTS.hour);
  const [minute, setMinute] = useState<number>(VISIBILITY_SCHEDULE_DEFAULTS.minute);
  const [timezone, setTimezone] = useState<string>(VISIBILITY_SCHEDULE_DEFAULTS.timezone);
  const [productLineScope, setProductLineScope] = useState<'all' | 'custom'>('all');
  const [selectedProductLineIds, setSelectedProductLineIds] = useState<string[]>([]);
  const [engineStrategy, setEngineStrategy] = useState<'all_online' | 'custom'>('all_online');
  const [selectedEngines, setSelectedEngines] = useState<VisibilityEngineKey[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const src = schedule;
    setEnabled(src?.enabled ?? VISIBILITY_SCHEDULE_DEFAULTS.enabled);
    setCadence(src?.cadence ?? VISIBILITY_SCHEDULE_DEFAULTS.cadence);
    setDayOfWeek(src?.dayOfWeek ?? VISIBILITY_SCHEDULE_DEFAULTS.dayOfWeek);
    setHour(src?.hour ?? VISIBILITY_SCHEDULE_DEFAULTS.hour);
    setMinute(src?.minute ?? VISIBILITY_SCHEDULE_DEFAULTS.minute);
    setTimezone(src?.timezone ?? VISIBILITY_SCHEDULE_DEFAULTS.timezone);

    const lineIds = src?.productLineIds ?? [];
    setProductLineScope(lineIds.length > 0 ? 'custom' : 'all');
    setSelectedProductLineIds(lineIds);

    const engs = src?.engines ?? [];
    setEngineStrategy(engs.length > 0 ? 'custom' : 'all_online');
    setSelectedEngines(engs);
  }, [open, schedule]);

  const minuteOptions = useMemo(() => {
    const values = BASE_MINUTE_VALUES.includes(minute)
      ? BASE_MINUTE_VALUES
      : [...BASE_MINUTE_VALUES, minute].sort((a, b) => a - b);
    return values.map((m) => ({
      value: m,
      label: `${String(m).padStart(2, '0')} 分`,
    }));
  }, [minute]);

  const timezoneOptions = useMemo(() => {
    const list = VISIBILITY_SCHEDULE_TIMEZONES.map((item) => ({
      value: item.value as string,
      label: item.label as string,
    }));
    if (timezone && !list.some((item) => item.value === timezone)) {
      list.unshift({ value: timezone, label: timezone });
    }
    return list;
  }, [timezone]);

  const productLineOptions = useMemo(
    () =>
      productLines.map((line) => {
        const promptCount = readProductLineMarketSeedPrompts(line.seedPromptsJson, market).length;
        return {
          value: line.id,
          label: `${line.name}（${promptCount} 问句）`,
        };
      }),
    [market, productLines],
  );

  const engineOptions = useMemo(
    () =>
      engines.map((eng) => ({
        value: eng.key,
        label: eng.available ? eng.label : `${eng.label}（离线）`,
      })),
    [engines],
  );

  const lastStatusLabel = useMemo(() => {
    const raw = schedule?.lastStatus;
    if (!raw) return '尚无执行记录';
    return VISIBILITY_SCHEDULE_STATUS_LABELS[raw as VisibilityScheduleStatus] ?? raw;
  }, [schedule?.lastStatus]);

  const showConsecutiveSkipAlert =
    (schedule?.consecutiveSkips ?? 0) >= VISIBILITY_SCHEDULE_CONSECUTIVE_SKIP_ALERT_THRESHOLD;

  const handleSave = async () => {
    if (readOnly) return;
    if (productLineScope === 'custom' && selectedProductLineIds.length === 0) {
      feedback.notifyError('请至少勾选一条产品线，或切换为全部产品线');
      return;
    }
    if (engineStrategy === 'custom' && selectedEngines.length === 0) {
      feedback.notifyError('请至少选择一个引擎，或切换为全部在线引擎');
      return;
    }

    setSaving(true);
    try {
      const saved = await updateVisibilitySchedule(brandId, market, {
        enabled,
        cadence,
        dayOfWeek,
        hour,
        minute,
        timezone,
        productLineIds: productLineScope === 'custom' ? selectedProductLineIds : [],
        engines: engineStrategy === 'custom' ? selectedEngines : [],
      });
      onSaved(saved);
      feedback.notifySuccess(saved.enabled ? '定时观测已开启' : '定时观测已保存');
      onClose();
    } catch (error) {
      feedback.notifyError(extractErrorMessage(error, '保存定时观测失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      title="定时观测"
      open={open}
      onClose={onClose}
      width={440}
      destroyOnClose={false}
      footer={
        <div className="gm-vis-schedule-footer">
          <Button onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button
            type="primary"
            data-testid="visibility-schedule-save-btn"
            loading={saving}
            disabled={readOnly || loading}
            onClick={() => void handleSave()}
          >
            保存
          </Button>
        </div>
      }
    >
      <div className="gm-vis-schedule-drawer-body" data-testid="visibility-schedule-drawer">
        {/* 1. 总开关 */}
        <div className="gm-vis-schedule-section gm-vis-schedule-row">
          <div>
            <div className="gm-vis-schedule-label">定时观测</div>
            <div className="gm-vis-schedule-hint">
              按当前市场（{market === 'GLOBAL' ? '海外' : '国内'}）独立开关
            </div>
          </div>
          <Switch
            checked={enabled}
            disabled={readOnly || loading}
            onChange={setEnabled}
            checkedChildren="开启"
            unCheckedChildren="暂停"
            data-testid="visibility-schedule-enabled-switch"
          />
        </div>

        {/* 2. 频率与时间 */}
        <div className="gm-vis-schedule-section">
          <div className="gm-vis-schedule-label">频率与时间</div>
          <div className="gm-vis-schedule-grid">
            <Select
              value={cadence}
              disabled={readOnly || loading}
              onChange={(val) => setCadence(val)}
              options={VISIBILITY_SCHEDULE_CADENCES.map((c) => ({
                value: c,
                label: VISIBILITY_SCHEDULE_CADENCE_LABELS[c],
              }))}
              aria-label="观测频率"
              data-testid="visibility-schedule-cadence"
            />
            <Select
              value={dayOfWeek}
              disabled={readOnly || loading}
              onChange={(val) => setDayOfWeek(val)}
              options={VISIBILITY_SCHEDULE_WEEKDAYS.map((w) => ({
                value: w.value,
                label: w.label,
              }))}
              aria-label="星期"
              data-testid="visibility-schedule-weekday"
            />
            <Select
              value={hour}
              disabled={readOnly || loading}
              onChange={(val) => setHour(val)}
              options={HOUR_OPTIONS}
              aria-label="小时"
              data-testid="visibility-schedule-hour"
            />
            <Select
              value={minute}
              disabled={readOnly || loading}
              onChange={(val) => setMinute(val)}
              options={minuteOptions}
              aria-label="分钟"
              data-testid="visibility-schedule-minute"
            />
          </div>
          <Select
            className="gm-vis-schedule-tz"
            value={timezone}
            disabled={readOnly || loading}
            onChange={(val) => setTimezone(val)}
            options={timezoneOptions}
            aria-label="时区"
            data-testid="visibility-schedule-timezone"
          />
        </div>

        {/* 3. 产品线范围 */}
        <div className="gm-vis-schedule-section">
          <div className="gm-vis-schedule-label">产品线范围</div>
          {productLines.length > 0 ? (
            <>
              <Radio.Group
                value={productLineScope}
                disabled={readOnly || loading}
                onChange={(e) => setProductLineScope(e.target.value as 'all' | 'custom')}
              >
                <Radio value="all">全部产品线</Radio>
                <Radio value="custom">指定产品线</Radio>
              </Radio.Group>
              {productLineScope === 'custom' ? (
                <Checkbox.Group
                  className="gm-vis-schedule-checklist"
                  value={selectedProductLineIds}
                  disabled={readOnly || loading}
                  onChange={(vals) => setSelectedProductLineIds(vals as string[])}
                  options={productLineOptions}
                />
              ) : null}
            </>
          ) : (
            <div className="gm-vis-schedule-hint">将按当前品牌市场最新监控问句执行</div>
          )}
        </div>

        {/* 4. 引擎策略 */}
        <div className="gm-vis-schedule-section">
          <div className="gm-vis-schedule-label">引擎策略</div>
          <Radio.Group
            value={engineStrategy}
            disabled={readOnly || loading}
            onChange={(e) => setEngineStrategy(e.target.value as 'all_online' | 'custom')}
          >
            <Radio value="all_online">全部在线引擎（推荐）</Radio>
            <Radio value="custom">指定引擎</Radio>
          </Radio.Group>
          {engineStrategy === 'custom' ? (
            <Checkbox.Group
              className="gm-vis-schedule-checklist"
              value={selectedEngines}
              disabled={readOnly || loading}
              onChange={(vals) => setSelectedEngines(vals as VisibilityEngineKey[])}
              options={engineOptions}
            />
          ) : null}
        </div>

        {/* 5. 运行状态区 */}
        <div className="gm-vis-schedule-section gm-vis-schedule-status-box">
          <div className="gm-vis-schedule-label">运行状态</div>
          <div className="gm-vis-schedule-status-row">
            <span className="gm-vis-schedule-status-key">下次执行</span>
            <span className="gm-num" data-testid="visibility-schedule-next-run">
              {schedule?.enabled && schedule.nextRunAt
                ? formatShanghaiDateTime(schedule.nextRunAt)
                : '未开启'}
            </span>
          </div>
          <div className="gm-vis-schedule-status-row">
            <span className="gm-vis-schedule-status-key">上次状态</span>
            <span data-testid="visibility-schedule-last-status">
              {lastStatusLabel}
              {schedule?.lastTriggeredAt
                ? ` · ${formatShanghaiDateTime(schedule.lastTriggeredAt)}`
                : ''}
            </span>
          </div>
          {schedule?.lastSkipReason ? (
            <div
              className="gm-vis-schedule-skip-reason"
              data-testid="visibility-schedule-skip-reason"
            >
              {schedule.lastSkipReason}
            </div>
          ) : null}
          {showConsecutiveSkipAlert ? (
            <div className="gm-vis-schedule-warn" data-testid="visibility-schedule-skip-alert">
              <StatusBadge tone="warning" label="连续跳过" />
              <span>已连续跳过 {schedule?.consecutiveSkips} 次，请检查点数余额或引擎状态</span>
            </div>
          ) : null}
        </div>
      </div>
    </Drawer>
  );
}
