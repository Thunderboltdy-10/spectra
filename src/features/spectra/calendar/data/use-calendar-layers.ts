"use client";

import { useEffect, useMemo, useRef } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../../convex/_generated/api";
import type { LayerWire, OutsideItemWire } from "../../../../../convex/calendarLayers";
import { expandOccurrences, stackDuplicates, type OutsideEvent } from "../../../../../shared/outside-calendar";
import { useQuery } from "../../data/use-kept-query";
import { useAuthedArgs } from "../../data/use-authed-args";
import type { CalendarItem } from "../domain/model";

/*
 * Calendars from outside Spectra (04, "Layers and their truth"): Google and
 * Outlook calendars, calendar links and the school's links. The server keeps a
 * window of their events; the page expands repeating ones for the days on
 * screen and lays them beside Spectra's own, never copying either way.
 */

export type CalendarLayer = LayerWire;
export type LayersState = NonNullable<ReturnType<typeof useCalendarLayers>["state"]>;

/** A layer's colour name as a CSS colour: the six prism hues. */
export const layerInk = (colour: string | undefined) => `var(--hue-${colour ?? "blue"})`;

export function useCalendarLayers() {
  const state = useQuery(api.calendarLayers.mine, useAuthedArgs({}, "account"));
  const checkOnOpen = useMutation(api.calendarLayers.checkOnOpen);
  const checked = useRef(false);
  // Without push channels the page asks once on opening whether anything changed (04, "Without pushes").
  useEffect(() => {
    if (checked.current || !state?.layers.length) return;
    checked.current = true;
    void checkOnOpen({}).catch(() => undefined);
  }, [checkOnOpen, state?.layers.length]);
  return {
    state: state ?? null,
    loading: state === undefined,
    setShown: useMutation(api.calendarLayers.setShown),
    onlyShow: useMutation(api.calendarLayers.onlyShow),
    showAll: useMutation(api.calendarLayers.showAll),
    setColour: useMutation(api.calendarLayers.setColour),
    setOptions: useMutation(api.calendarLayers.setOptions),
    remove: useMutation(api.calendarLayers.remove),
    addLink: useMutation(api.calendarLayers.addLink),
    syncNow: useMutation(api.calendarLayers.syncNow),
    resetFeed: useMutation(api.calendarLayers.resetFeed),
    stopFeed: useMutation(api.calendarLayers.stopFeed),
  };
}

/** An all-day event is kept from UTC midnight to UTC midnight; on the page it is that same day where the person is. */
function dayHere(at: number) {
  const day = new Date(at);
  return new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()).getTime();
}
/** And back, for the calendar it lives in. */
export function dayThere(at: number) {
  const day = new Date(at);
  return Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
}

function asEvent(row: OutsideItemWire): OutsideEvent | null {
  if (row.startAt === undefined) return null;
  return {
    providerId: row.providerId,
    icalUid: row.icalUid,
    title: row.title,
    startAt: row.startAt,
    endAt: row.endAt ?? row.startAt,
    allDay: row.allDay,
    timezone: row.timezone,
    location: row.location,
    description: row.description,
    status: row.status === "cancelled" ? "cancelled" : row.status === "tentative" ? "tentative" : "confirmed",
    rule: row.rule,
    exdates: row.exdates,
    seriesId: row.seriesId,
    originalStartAt: row.originalStartAt,
  };
}

/**
 * Outside events between `from` and `to`, as calendar items: each occurrence
 * of a series on its own day, in its calendar's colour, read-only. The same
 * event in two shown calendars is stacked as one, marked with the other.
 */
export function useOutsideItems(from: number, to: number, layers: readonly CalendarLayer[] | undefined) {
  // Asked in whole weeks so scrolling a day does not ask again.
  const WEEK = 7 * 86_400_000;
  const askFrom = Math.floor(from / WEEK) * WEEK;
  const askTo = Math.ceil(to / WEEK) * WEEK;
  const shown = (layers ?? []).filter((layer) => layer.kind === "calendar" && layer.shown);
  const result = useQuery(api.calendarLayers.range, useAuthedArgs(shown.length ? { from: askFrom, to: askTo } : "skip", "account"));
  return useMemo<CalendarItem[]>(() => {
    if (!result?.items.length) return [];
    const byLayer = new Map(shown.map((layer) => [String(layer.id), layer]));
    const rows = new Map<string, OutsideItemWire[]>();
    for (const row of result.items) {
      const list = rows.get(String(row.layerId));
      if (list) list.push(row);
      else rows.set(String(row.layerId), [row]);
    }
    const occurrences = [...rows].flatMap(([layerId, list]) => {
      const layer = byLayer.get(layerId);
      if (!layer) return [];
      const events = list.flatMap((row) => {
        const event = asEvent(row);
        return event ? [{ event, row }] : [];
      });
      const rowOf = new Map(events.map(({ event, row }) => [event.providerId, row]));
      return expandOccurrences(events.map(({ event }) => event), askFrom, askTo).map((occurrence) => ({
        key: `${layerId}:${occurrence.occurrenceKey}`,
        layerId,
        layer,
        row: rowOf.get(occurrence.providerId),
        occurrence,
        icalUid: occurrence.icalUid,
        title: occurrence.title,
        startAt: occurrence.startAt,
        endAt: occurrence.endAt,
      }));
    });
    const stacks = stackDuplicates(occurrences);
    return stacks.flatMap(({ shown: first, also }) => {
      // A layer set to hide its copies gives way to the other calendar's.
      const members = [first, ...also];
      const kept = members.find((member) => !member.layer.hideDuplicates) ?? first;
      const others = members.filter((member) => member !== kept);
      const { occurrence, layer } = kept;
      const name = layer.connection && layers?.some((other) => other.id !== layer.id && other.name === layer.name)
        ? `${layer.connection.nickname} · ${layer.name}`
        : layer.name;
      const item: CalendarItem = {
        id: `outside:${kept.key}`,
        kind: "personal_event",
        title: occurrence.title || "Busy",
        notes: undefined,
        startAt: occurrence.allDay ? dayHere(occurrence.startAt) : occurrence.startAt,
        endAt: occurrence.allDay ? dayHere(occurrence.endAt) : Math.max(occurrence.endAt, occurrence.startAt),
        allDay: occurrence.allDay,
        timezone: occurrence.timezone ?? "UTC",
        timePrecision: occurrence.allDay ? "date_only" : "exact",
        status: "active",
        sourceLocked: true,
        location: occurrence.location,
        linkedWorkIds: [],
        revision: 0,
        outside: {
          layerId: String(layer.id),
          layerName: name,
          ink: layerInk(layer.colour),
          provider: layer.connection?.provider === "google" || layer.connection?.provider === "microsoft" ? layer.connection.provider : undefined,
          accountName: layer.connection?.nickname ?? (layer.school ? "School" : layer.host),
          webUrl: kept.row?.webUrl,
          description: occurrence.description,
          ...(kept.row?.guests ? { guests: true } : {}),
          ...(layer.writable && layer.connection && !kept.row?.guests
            ? { event: { providerId: occurrence.providerId, date: occurrence.startAt, repeats: Boolean(occurrence.rule || occurrence.seriesId || kept.row?.masterId) } }
            : {}),
          also: others.map((member) => ({ layerName: member.layer.name, ink: layerInk(member.layer.colour) })),
          linkKey: `outside:${layer.id}:${occurrence.icalUid ?? occurrence.providerId}:${occurrence.startAt}`,
        },
      };
      return [item];
    });
    // `shown` follows `layers`; the layers' identity is what matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, layers, askFrom, askTo]);
}
