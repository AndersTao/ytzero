import DeviceSessions from "../DeviceSessions";
import { useI18n } from "../../i18n";
import { SettingsSection } from "../ui";
import InvidiousClientSettings from "./InvidiousClientSettings";
import WebSubSettings from "./WebSubSettings";

/**
 * Settings → Client access, in three parts that have nothing else in common:
 * the devices signed in to this profile with a code, the tokens apps sign in
 * with, and — for an administrator — what applies to the whole server.
 */
export default function ClientAccessSettings({ showToast, isPrimary }: { showToast: (message: string) => void; isPrimary: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <SettingsSection title={t("devicesTitle")} description={t("devicesHint")}>
        <DeviceSessions showToast={showToast} />
      </SettingsSection>
      <InvidiousClientSettings />
      {isPrimary && (
        <SettingsSection title={t("serverWideTitle")} description={t("serverWideHint")}>
          <WebSubSettings showToast={showToast} />
        </SettingsSection>
      )}
    </>
  );
}
