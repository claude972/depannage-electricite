import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { isDevice } from 'expo-device';
import { Platform } from 'react-native';
import { z } from 'zod';

export const nativePushState = z.object({ available: z.boolean(), device: z.enum(['none', 'current', 'other']) });
export const NATIVE_PUSH_PATH = '/api/notifications/native-push';

export function showForegroundNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

/** Demande l'autorisation seulement après un geste de l'utilisateur, puis renvoie le jeton de cet appareil. */
export async function devicePushToken(): Promise<{ token: string; platform: 'ios' | 'android' }> {
  if ((Platform.OS !== 'ios' && Platform.OS !== 'android') || !isDevice) throw new Error('Les notifications demandent un téléphone réel.');
  if (Platform.OS === 'android')
    await Notifications.setNotificationChannelAsync('default', { name: 'Notifications', importance: Notifications.AndroidImportance.HIGH });
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) throw new Error('Autorisez les notifications de DomDépannage dans les réglages du téléphone, puis réessayez.');
  const projectId: unknown = Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== 'string') throw new Error('Les notifications ne sont pas configurées dans cette version.');
  try { return { token: (await Notifications.getExpoPushTokenAsync({ projectId })).data, platform: Platform.OS }; }
  catch { throw new Error('Ce téléphone n’a pas pu être inscrit aux notifications. Vérifiez votre connexion et réessayez.'); }
}
