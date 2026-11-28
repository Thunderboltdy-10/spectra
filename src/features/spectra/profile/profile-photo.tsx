"use client";

import { useUser } from "@clerk/nextjs";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";

/*
 * The passport photo, which changes the profile picture. The file goes to the
 * sign-in provider's image store, which serves it from a cache everywhere; the
 * account keeps only its address. A picture is cut square and made small in the
 * browser first, so nothing large is ever uploaded.
 */

const SIDE = 384;
const MAX_BYTES = 10 * 1024 * 1024;

async function squareImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(SIDE, side);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't read pictures.");
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("That picture couldn't be read."))), "image/jpeg", 0.86),
  );
}

export function ProfilePhoto({ name, avatarUrl, onChanged }: { name: string; avatarUrl?: string; onChanged: (url?: string) => void }) {
  const { user } = useUser();
  const setAvatar = useMutation(api.identity.setAvatar);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const initials = name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();

  const save = async (file: File | null) => {
    if (!user) return;
    setBusy(true);
    try {
      if (file && file.size > MAX_BYTES) throw new Error("Pick a picture under 10 MB.");
      await user.setProfileImage({ file: file ? await squareImage(file) : null });
      await user.reload();
      const url = file && user.hasImage ? user.imageUrl : undefined;
      await setAvatar({ avatarUrl: url });
      onChanged(url);
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : "The picture couldn't be changed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void save(file);
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={busy || !user}>
          <button type="button" className="passport-photo passport-photo--button" aria-label="Change profile picture" aria-busy={busy}>
            {avatarUrl ? (
              // Clerk's image CDN; next/image would need a broad remotePatterns allowlist.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl} alt="" width={96} height={96} decoding="async" />
            ) : (
              <span>{initials}</span>
            )}
            <span className="passport-photo-edit" aria-hidden>
              <Icon name="edit" size={14} />
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => input.current?.click()}>
            <Icon name="upload" size={16} />
            {avatarUrl ? "Change picture" : "Add a picture"}
          </DropdownMenuItem>
          {avatarUrl ? (
            <DropdownMenuItem onSelect={() => void save(null)}>
              <Icon name="trash" size={16} />
              Remove picture
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
