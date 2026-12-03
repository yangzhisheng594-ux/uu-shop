/** UU优选 C 端：本地优先，后端可用时自动同步订单状态 */
let remoteSync = null;
try {
    remoteSync = require('./utils/remote-sync');
} catch (error) {
    remoteSync = null;
}

App({
    globalData: {
        appName: 'UU优选',
    },

    onLaunch() {
        if (remoteSync && remoteSync.pullOrders) {
            try { remoteSync.pullOrders(); } catch (error) { /* 后端未启动时使用本地数据 */ }
        }
    },
});
