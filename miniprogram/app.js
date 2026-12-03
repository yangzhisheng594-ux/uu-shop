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
        if (!remoteSync) return;
        // 先重放上次未成功的同步任务，再拉取最新状态
        try {
            if (remoteSync.flush) {
                remoteSync.flush(() => {
                    if (remoteSync.pullOrders) remoteSync.pullOrders();
                });
            } else if (remoteSync.pullOrders) {
                remoteSync.pullOrders();
            }
        } catch (error) {
            // 后端未启动时使用本地数据
        }
    },

    onShow() {
        // 回到前台补一次重放，覆盖"网络恢复后用户切回小程序"的场景
        if (remoteSync && remoteSync.flush) {
            try { remoteSync.flush(); } catch (error) { /* 忽略 */ }
        }
    },
});
