/**
 * Tour ids and where each one runs. The steps (wording, order) come from the server
 * (GET /api/tours, edited by admins under App tours); this app only knows which screen element a
 * step's `target` names (<TourTarget id=...> / tourTab(id)).
 */

/** Tours that run on a role's home screen; these can be replayed from the account screen. */
export type HomeTourId =
  | 'consumer.home'
  | 'vendor.home'
  | 'rider.home'
  | 'manager.home'
  | 'company.home';

/** Tours for one screen: they start the first time it opens, and the ? in its header replays them. */
export type ScreenTourId =
  | 'consumer.cart'
  | 'consumer.order'
  | 'vendor.listings'
  | 'vendor.earnings'
  | 'vendor.branches'
  | 'vendor.team'
  | 'rider.earnings'
  | 'rider.delivery'
  | 'manager.stock';

export type TourId = HomeTourId | ScreenTourId;

/** Screen each tour runs on, used by "Watch the app tour again". */
export const TOUR_HOME: Record<HomeTourId, string> = {
  'consumer.home': '/(tabs)',
  'vendor.home': '/(vendor)',
  'rider.home': '/(rider)',
  'manager.home': '/(manager)',
  'company.home': '/(company)',
};
