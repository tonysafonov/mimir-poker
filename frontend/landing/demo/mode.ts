// Offline builds retain the recorded tour. Production and the local API preview use FastAPI.
declare const __DEMO_API__: boolean;
export const liveDemo = __DEMO_API__;
