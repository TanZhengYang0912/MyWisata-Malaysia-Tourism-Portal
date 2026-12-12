import { createInstance } from "i18next";
import common from "@/app/i18n/locales/en/common.json";

const instance = createInstance();
void instance.init({
  lng: "en",
  initAsync: false,
  resources: { en: { common } },
  interpolation: { escapeValue: false },
});

// Keep domain keys observable while rendering shared formatting with the real catalog.
export const translateCommon = instance.getFixedT("en", "common");
