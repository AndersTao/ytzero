import { useEffect, useMemo, useState } from "react";
import { GripVertical } from "lucide-react";
import type { UserPlaylist, UserPlaylistRule } from "../../api";
import { emit } from "../../events";
import { useI18n } from "../../i18n";
import { playlistOrderApi } from "../../playlistOrderApi";
import { movedItem } from "../../playlistReorder";
import { PlaylistSettingsItem } from "./SettingsEditors";

/**
 * The profile's playlists in Settings, in the order "My playlists" shows them
 * everywhere. While nothing is searched for, each has a grip: drag it, or
 * focus it and press Up or Down, to move the playlist. The order on screen is
 * then sent whole, as a playlist's own videos are (see reorderUserPlaylist).
 */
export function PlaylistSettingsList({
  playlists,
  reorderable,
  rules,
  reload,
  showToast,
}: {
  playlists: UserPlaylist[];
  reorderable: boolean;
  rules: Record<number, UserPlaylistRule[]>;
  reload: () => void;
  showToast: (m: string) => void;
}) {
  const { t } = useI18n();
  const [order, setOrder] = useState<number[]>(() => playlists.map((playlist) => playlist.id));
  const [carriedId, setCarriedId] = useState<number | null>(null);

  // A reload (a playlist made, renamed or removed) is the order from now on,
  // unless one is being carried right now.
  useEffect(() => {
    if (carriedId === null) setOrder(playlists.map((playlist) => playlist.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlists]);

  const shown = useMemo(() => {
    const byId = new Map(playlists.map((playlist) => [playlist.id, playlist]));
    const listed = order.flatMap((id) => byId.get(id) ?? []);
    return listed.concat(playlists.filter((playlist) => !order.includes(playlist.id)));
  }, [order, playlists]);

  const save = async (asked: number[]) => {
    try {
      await playlistOrderApi.reorder(asked);
      emit("playlists-changed");
    } catch {
      showToast(t("error"));
    }
    // The page's own list is loaded again either way, so a search typed and
    // cleared afterwards shows the order the server now holds.
    reload();
  };

  const carryTo = (id: number, toIndex: number) => {
    setOrder((current) => {
      const from = current.indexOf(id);
      return from < 0 || from === toIndex ? current : movedItem(current, from, toIndex);
    });
  };

  const moveBy = (id: number, step: number) => {
    const from = order.indexOf(id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= order.length) return;
    const next = movedItem(order, from, to);
    setOrder(next);
    void save(next);
  };

  // Followed on the window, as on a playlist's page: the grip's own row moves
  // under the pointer while it is carried, and would miss the release.
  useEffect(() => {
    if (carriedId === null) return;
    const over = (event: PointerEvent) => {
      const under = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-playlist-order-index]");
      const index = Number(under?.dataset.playlistOrderIndex);
      if (Number.isInteger(index)) carryTo(carriedId, index);
    };
    const drop = () => {
      setCarriedId(null);
      void save(order);
    };
    window.addEventListener("pointermove", over);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", drop);
    return () => {
      window.removeEventListener("pointermove", over);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", drop);
    };
  });

  return (
    <div className={`playlist-settings-list${reorderable ? " playlist-settings-list--reorderable" : ""}`}>
      {shown.map((playlist, index) => (
        <div
          key={playlist.id}
          className={`playlist-settings-order${carriedId === playlist.id ? " is-carried" : ""}`}
          data-playlist-order-index={reorderable ? index : undefined}
        >
          <PlaylistSettingsItem
            playlist={playlist}
            rules={rules[playlist.id] ?? []}
            reload={reload}
            showToast={showToast}
            grip={reorderable && shown.length > 1 ? (
              <button
                type="button"
                className="playlist-settings-grip"
                aria-label={`${t("playlistReorderHint")}: ${playlist.name}`}
                title={t("playlistReorderHint")}
                onPointerDown={(event) => { event.preventDefault(); setCarriedId(playlist.id); }}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                  event.preventDefault();
                  moveBy(playlist.id, event.key === "ArrowUp" ? -1 : 1);
                }}
              ><GripVertical size={16} /></button>
            ) : undefined}
          />
        </div>
      ))}
    </div>
  );
}
