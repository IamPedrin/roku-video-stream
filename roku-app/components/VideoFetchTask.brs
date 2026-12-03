sub init()
    m.top.functionName = "fetchVideos"
end sub

sub fetchVideos()
    url = m.top.apiUrl
    if url = invalid or url = ""
        m.top.errorMessage = "URL do servidor nao configurada em source/config.brs."
        return
    end if

    print "[VideoFetchTask] GET " + url

    transfer = CreateObject("roUrlTransfer")
    port = CreateObject("roMessagePort")
    transfer.SetMessagePort(port)
    transfer.SetUrl(url)
    transfer.EnableEncodings(true)
    transfer.AddHeader("Accept", "application/json")

    if Left(LCase(url), 8) = "https://"
        transfer.SetCertificatesFile("common:/certs/ca-bundle.crt")
        transfer.InitClientCertificates()
    end if

    started = transfer.AsyncGetToString()
    if not started
        print "[VideoFetchTask] Falha ao iniciar AsyncGetToString()"
        m.top.errorMessage = "Nao foi possivel iniciar a requisicao para " + url
        return
    end if

    ' Timeout de 10 segundos para nao travar se o PC estiver offline ou bloqueado no Firewall
    msg = Wait(10000, port)
    if msg = invalid
        transfer.AsyncCancel()
        print "[VideoFetchTask] Timeout apos 10s conectando em " + url
        m.top.errorMessage = "Tempo esgotado conectando em " + url + chr(10) + "Verifique se o servidor Node.js esta rodando e se a porta esta liberada no Firewall do Windows."
        return
    end if

    if type(msg) <> "roUrlEvent"
        print "[VideoFetchTask] Evento inesperado: " + type(msg)
        m.top.errorMessage = "Resposta inesperada da rede."
        return
    end if

    code = msg.GetResponseCode()
    print "[VideoFetchTask] HTTP status: " + code.toStr()

    if code <> 200
        reason = msg.GetFailureReason()
        if reason = invalid then reason = ""
        print "[VideoFetchTask] Erro HTTP " + code.toStr() + " - " + reason
        m.top.errorMessage = "Erro ao conectar no servidor (HTTP " + code.toStr() + "). " + reason + chr(10) + "URL: " + url
        return
    end if

    rawBody = msg.GetString()
    parsed = ParseJson(rawBody)

    if parsed = invalid or type(parsed) <> "roAssociativeArray" or parsed.videos = invalid or type(parsed.videos) <> "roArray"
        print "[VideoFetchTask] JSON invalido retornado pelo servidor"
        m.top.errorMessage = "O servidor respondeu com JSON inesperado."
        return
    end if

    rootNode = CreateObject("roSGNode", "ContentNode")
    count = 0

    for each item in parsed.videos
        if type(item) = "roAssociativeArray" and item.title <> invalid and item.streamUrl <> invalid
            videoNode = rootNode.CreateChild("ContentNode")
            videoNode.title = item.title
            videoNode.url = item.streamUrl

            if item.streamFormat <> invalid and item.streamFormat <> ""
                videoNode.streamFormat = LCase(item.streamFormat)
            else
                videoNode.streamFormat = "mp4"
            end if

            videoId = ""
            if item.id <> invalid then videoId = item.id

            folderName = ""
            if item.folder <> invalid then folderName = item.folder

            playbackMode = "direct"
            if item.playbackMode <> invalid then playbackMode = item.playbackMode

            videoNode.addFields({
                videoId: videoId
                folder: folderName
                playbackMode: playbackMode
            })

            count = count + 1
        end if
    end for

    print "[VideoFetchTask] Carregados " + count.toStr() + " video(s) com sucesso."
    m.top.videoCount = count
    m.top.content = rootNode
end sub
