const { cloud } = require('./utils/cloud');

App({
    globalData: {
        appName: 'UU优选',
        storeType: '商店',
    },

    ensureSession() {
        if (!this.sessionPromise) {
            this.sessionPromise = cloud.auth.getSession();
        }
        return this.sessionPromise;
    },

    resetSession() {
        this.sessionPromise = null;
    },
});
