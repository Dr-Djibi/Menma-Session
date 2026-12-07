const { BufferJSON } = require('@whiskeysockets/baileys');

function captureAuthState(state, keys = {}) {
    const auth = {
        creds: state.creds,
        keys: {
            get: async (type, ids) => {
                const records = await state.keys.get(type, ids);
                const typeKeys = keys[type] || (keys[type] = {});
                for (const id of ids) {
                    if (records[id] !== undefined && records[id] !== null) {
                        typeKeys[id] = records[id];
                    }
                }
                return records;
            },
            set: async (data) => {
                await state.keys.set(data);
                for (const [type, records] of Object.entries(data)) {
                    const typeKeys = keys[type] || (keys[type] = {});
                    for (const [id, value] of Object.entries(records)) {
                        if (value === null || value === undefined) {
                            delete typeKeys[id];
                        } else {
                            typeKeys[id] = value;
                        }
                    }
                }
            }
        }
    };

    return {
        auth,
        serialize: (creds = state.creds) => JSON.stringify({ creds, keys }, BufferJSON.replacer)
    };
}

module.exports = { captureAuthState };
