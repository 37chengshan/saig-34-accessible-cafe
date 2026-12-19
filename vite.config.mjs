import {voiceApi} from './server/api.mjs'
function mount(server){server.middlewares.use(voiceApi)}
export default {plugins:[{name:'cafe-voice',configureServer:mount,configurePreviewServer:mount}]}
