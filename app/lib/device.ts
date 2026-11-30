// A random id for this install (or browser), sent with every request as
// x-device-id. The server uses it to keep each device's offline downloads and
// letters apart. It identifies nothing about the person or the device.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

const KEY = "device-id";
const make = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export let deviceId: string | null = null;

if (Platform.OS === "web" && typeof localStorage !== "undefined") {
  try {
    deviceId = localStorage.getItem(KEY) ?? make();
    localStorage.setItem(KEY, deviceId);
  } catch {
    deviceId = make();
  }
}

export const deviceReady: Promise<string> =
  deviceId !== null
    ? Promise.resolve(deviceId)
    : AsyncStorage.getItem(KEY)
        .then(async (saved) => {
          const id = saved ?? make();
          if (!saved) await AsyncStorage.setItem(KEY, id);
          return id;
        })
        .catch(() => make())
        .then((id) => (deviceId = id));
