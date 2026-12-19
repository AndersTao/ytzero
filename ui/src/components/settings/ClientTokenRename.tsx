import { useState } from "react";
import { Pencil } from "lucide-react";
import { useI18n } from "../../i18n";
import { Button, Dialog, Input } from "../ui";
import { invidiousClientApi, type InvidiousClientToken } from "./invidiousClientApi";

/** Gives a client token another name, so it can still be told apart later. */
export default function ClientTokenRename({ token, disabled, onRenamed }: {
  token: InvidiousClientToken;
  disabled: boolean;
  onRenamed: (rename: () => Promise<void>) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState<string | null>(null);
  const save = () => {
    const label = name ?? "";
    setName(null);
    onRenamed(async () => { await invidiousClientApi.renameToken(token.id, label); });
  };
  return <>
    <Button size="sm" variant="ghost" disabled={disabled} leadingIcon={<Pencil />} onClick={() => setName(token.label)}>{t("devicesRename")}</Button>
    {name !== null && <Dialog
      open
      onOpenChange={(open) => { if (!open) setName(null); }}
      title={t("devicesRename")}
      closeLabel={t("close")}
      footer={<Button variant="primary" disabled={!name.trim()} onClick={save}>{t("devicesSave")}</Button>}
    >
      <Input autoFocus value={name} maxLength={60} aria-label={t("invidiousTokenLabel")} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && name.trim()) save(); }} />
    </Dialog>}
  </>;
}
