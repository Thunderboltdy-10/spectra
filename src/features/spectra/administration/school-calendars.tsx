"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { layerInk } from "../calendar/data/use-calendar-layers";
import { AdminButton, AdminSectionHeader } from "./shared";

/** The school's calendar links (docs/workspace/09-admin.md): each becomes School · Calendar for every member. */
export function SchoolCalendars() {
  const layers = useQuery(api.calendarLayers.schoolCalendars, {});
  const add = useMutation(api.calendarLayers.addLink);
  const remove = useMutation(api.calendarLayers.remove);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  if (!layers) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    try {
      const result = await add({ url: url.trim(), forSchool: true });
      toast.success(result.existed ? "That calendar is already here." : "Added. Everyone sees it as School · Calendar.");
      setUrl("");
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "That calendar wasn’t added. Check the address and try again." }).message);
    } finally {
      setBusy(false);
    }
  }

  async function drop(layerId: Id<"calendarLayers">, name: string) {
    try {
      await remove({ layerId });
      toast.success(`${name} is gone from everyone’s calendar.`);
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "It wasn’t removed. Try again." }).message);
    }
  }

  return (
    <section className="days-card">
      <AdminSectionHeader
        title="School calendars"
        count={layers.length || undefined}
        detail="Paste a calendar link (.ics) with school events. Everyone sees it in their Calendar and can hide it."
      />
      <ul className="days-rows">
        {layers.map((layer) => (
          <li key={layer.id} className="days-row" data-still>
            <span className="days-cal-dot" data-state={layer.state} style={{ background: layer.state === "ready" || layer.state === "syncing" ? layerInk(layer.colour) : undefined }} aria-hidden />
            <span className="days-row-name">{layer.name}</span>
            <span className="days-row-tag">
              {layer.state === "syncing" ? "Reading…" : layer.state === "ready" ? `${layer.itemCount} events` : "Can’t be read"}
            </span>
            <button type="button" className="days-row-remove" aria-label={`Remove ${layer.name}`} onClick={() => void drop(layer.id, layer.name)}>
              <Icon name="close" size={13} />
            </button>
          </li>
        ))}
      </ul>
      <form className="days-cal-add" onSubmit={(event) => void submit(event)}>
        <input type="url" inputMode="url" aria-label="Calendar link" placeholder="https:// or webcal://" value={url} onChange={(event) => setUrl(event.target.value)} />
        <AdminButton type="submit" disabled={busy || !url.trim()}>
          Add calendar
        </AdminButton>
      </form>
    </section>
  );
}
