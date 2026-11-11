const { cloud } = require('../../utils/cloud');

function runtimeAppId() {
    try {
        return wx.getAccountInfoSync().miniProgram.appId;
    } catch (error) {
        return '';
    }
}

Component({
    options: {
        addGlobalClass: true,
    },

    data: {
        loading: false,
        errorText: '',
    },

    methods: {
        handleLogin() {
            if (this.data.loading) return;
            this.setData({ loading: true, errorText: '' });
            wx.login({
                success: async (result) => {
                    try {
                        const appid = runtimeAppId();
                        if (!result.code || !appid) {
                            this.setData({ loading: false, errorText: '当前环境不支持微信登录，请在微信中打开' });
                            return;
                        }
                        const signedIn = await cloud.auth.signInWithWechat(result.code, appid);
                        if (signedIn.error || !signedIn.data) {
                            this.setData({
                                loading: false,
                                errorText: (signedIn.error && signedIn.error.message) || '登录失败，请重试',
                            });
                            return;
                        }
                        getApp().resetSession();
                        this.setData({ loading: false, errorText: '' });
                        this.triggerEvent('signedin', { user: signedIn.data.user });
                    } catch (error) {
                        console.error('[WorkBuddy Cloud] login failed', JSON.stringify({
                            stage: 'wechat-login-handler',
                            message: error.message || '微信登录失败，请重试',
                        }));
                        this.setData({ loading: false, errorText: '微信登录失败，请重试' });
                    }
                },
                fail: (error) => {
                    console.error('[WorkBuddy Cloud] login failed', JSON.stringify({
                        stage: 'wx.login',
                        message: error.errMsg || '微信登录失败，请重试',
                    }));
                    this.setData({ loading: false, errorText: '微信登录失败，请重试' });
                },
            });
        },
    },
});
