import { http } from "./apiHttp";

// The profile's playlists ("My playlists"), sent as one whole order, as a
// playlist's own videos are (api.reorderUserPlaylist).
export const playlistOrderApi = {
  reorder: (playlistIds: number[]) =>
    http<{ playlist_ids: number[] }>("/playlists/order", { method: "PUT", body: JSON.stringify({ playlist_ids: playlistIds }) }),
};
