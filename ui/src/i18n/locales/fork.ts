import { deviceMessages } from "./devices";
import { liveStreamMessages } from "./liveStreams";
import { webSubMessages } from "./websub";

/*
 * What the fork's own features say, in every language but Danish (which lists
 * all its messages itself). Each language file spreads its entry from here, so
 * a new upstream version meets one line per language and no more.
 */
export const forkMessages = {
  en: {
    clientAccessNav: "Client access",
    savedForLater: "Saved for later",
    backToYouTube: "Back to YouTube",
    savedForLaterOnMain: "Saved for later on Main",
    savedForLaterOnMainHint: "Shows the videos you save for later as a row on Main. Turned off, they are only in the Saved for later playlist.",
    ...deviceMessages.en,
    ...liveStreamMessages.en,
    ...webSubMessages.en,
  },
  de: {
    clientAccessNav: "Client-Zugriff",
    savedForLater: "Für später gespeichert",
    backToYouTube: "Zurück zu YouTube",
    savedForLaterOnMain: "Für später gespeichert unter Start",
    savedForLaterOnMainHint: "Zeigt die für später gespeicherten Videos als Reihe unter Start. Ausgeschaltet sind sie nur in der Playlist „Für später gespeichert“.",
    ...deviceMessages.de,
    ...liveStreamMessages.de,
    ...webSubMessages.de,
  },
  es: {
    clientAccessNav: "Acceso de clientes",
    savedForLater: "Guardado para más tarde",
    backToYouTube: "Volver a YouTube",
    savedForLaterOnMain: "Guardado para más tarde en Inicio",
    savedForLaterOnMainHint: "Muestra los vídeos que guardas para más tarde como una fila en Inicio. Si se desactiva, solo están en la lista Guardado para más tarde.",
    ...deviceMessages.es,
    ...liveStreamMessages.es,
    ...webSubMessages.es,
  },
  fr: {
    clientAccessNav: "Accès client",
    savedForLater: "Enregistré pour plus tard",
    backToYouTube: "Retour sur YouTube",
    savedForLaterOnMain: "Enregistré pour plus tard sur l’accueil",
    savedForLaterOnMainHint: "Affiche les vidéos enregistrées pour plus tard dans une rangée de l’accueil. Désactivé, elles ne sont que dans la playlist Enregistré pour plus tard.",
    ...deviceMessages.fr,
    ...liveStreamMessages.fr,
    ...webSubMessages.fr,
  },
  hu: {
    clientAccessNav: "Kliens-hozzáférés",
    savedForLater: "Későbbre mentve",
    backToYouTube: "Vissza a YouTube-ra",
    savedForLaterOnMain: "Későbbre mentve a Kezdőlapon",
    savedForLaterOnMainHint: "A későbbre mentett videókat sorként mutatja a Kezdőlapon. Kikapcsolva csak a Későbbre mentve lejátszási listában vannak.",
    ...deviceMessages.hu,
    ...liveStreamMessages.hu,
    ...webSubMessages.hu,
  },
  ja: {
    clientAccessNav: "クライアントアクセス",
    savedForLater: "後で見る",
    backToYouTube: "YouTubeに戻る",
    savedForLaterOnMain: "メインページに「後で見る」を表示",
    savedForLaterOnMainHint: "後で見るに保存した動画をメインページに行として表示します。オフにすると「後で見る」プレイリストにのみ表示されます。",
    ...deviceMessages.ja,
    ...liveStreamMessages.ja,
    ...webSubMessages.ja,
  },
  pl: {
    clientAccessNav: "Dostęp klienta",
    savedForLater: "Zapisane na później",
    backToYouTube: "Wróć do YouTube",
    savedForLaterOnMain: "Zapisane na później na stronie głównej",
    savedForLaterOnMainHint: "Pokazuje filmy zapisane na później jako rząd na stronie głównej. Po wyłączeniu są tylko na playliście Zapisane na później.",
    ...deviceMessages.pl,
    ...liveStreamMessages.pl,
    ...webSubMessages.pl,
  },
  "pt-BR": {
    clientAccessNav: "Acesso de clientes",
    savedForLater: "Salvo para depois",
    backToYouTube: "Voltar ao YouTube",
    savedForLaterOnMain: "Salvo para depois em Principal",
    savedForLaterOnMainHint: "Mostra os vídeos salvos para depois como uma fileira em Principal. Desativado, eles ficam apenas na playlist Salvo para depois.",
    ...deviceMessages["pt-BR"],
    ...liveStreamMessages["pt-BR"],
    ...webSubMessages["pt-BR"],
  },
  ru: {
    clientAccessNav: "Доступ клиентов",
    savedForLater: "Отложенное",
    backToYouTube: "Вернуться на YouTube",
    savedForLaterOnMain: "Отложенное на главной",
    savedForLaterOnMainHint: "Показывает отложенные видео отдельным рядом на главной. Если выключить, они останутся только в плейлисте «Отложенное».",
    ...deviceMessages.ru,
    ...liveStreamMessages.ru,
    ...webSubMessages.ru,
  },
};
