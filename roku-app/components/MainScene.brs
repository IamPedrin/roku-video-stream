sub init()
    print "[MainScene] init()"

    m.config = GetServerConfig()
    m.isLoading = false
    m.fetchTask = invalid

    m.headerSubtitle = m.top.findNode("headerSubtitle")
    m.bannerBg = m.top.findNode("bannerBg")
    m.bannerLabel = m.top.findNode("bannerLabel")
    m.statusLabel = m.top.findNode("statusLabel")
    m.videoList = m.top.findNode("videoList")
    m.footerLabel = m.top.findNode("footerLabel")
    m.videoPlayer = m.top.findNode("videoPlayer")

    m.headerSubtitle.text = "Servidor: " + m.config.baseUrl

    m.videoList.observeField("itemSelected", "onVideoSelected")
    m.videoList.observeField("itemFocused", "onVideoFocused")
    m.videoPlayer.observeField("state", "onVideoStateChanged")

    loadVideos()
end sub

sub loadVideos()
    if m.isLoading then return

    m.isLoading = true
    hideBanner()
    m.videoList.visible = false
    m.footerLabel.text = ""
    m.statusLabel.text = "Conectando em " + m.config.videosUrl + "..."
    m.statusLabel.visible = true

    ' Garante que a MainScene receba teclas durante carregamento/erro
    m.top.setFocus(true)

    if m.fetchTask <> invalid
        m.fetchTask.unobserveField("content")
        m.fetchTask.unobserveField("errorMessage")
        m.fetchTask.control = "STOP"
        m.fetchTask = invalid
    end if

    m.fetchTask = CreateObject("roSGNode", "VideoFetchTask")
    m.fetchTask.apiUrl = m.config.videosUrl
    m.fetchTask.observeField("content", "onVideosLoaded")
    m.fetchTask.observeField("errorMessage", "onVideosError")
    m.fetchTask.control = "RUN"
end sub

sub onVideosLoaded()
    m.isLoading = false

    content = m.fetchTask.content
    count = m.fetchTask.videoCount

    if content = invalid or count = 0
        m.videoList.visible = false
        m.statusLabel.text = "Nenhum video (.mp4 ou .mkv) encontrado no servidor." + chr(10) + chr(10) + "Pressione OK para atualizar."
        m.statusLabel.visible = true
        m.headerSubtitle.text = "Servidor: " + m.config.baseUrl + "   |   0 videos"
        m.top.setFocus(true)
        return
    end if

    m.headerSubtitle.text = "Servidor: " + m.config.baseUrl + "   |   " + count.toStr() + " video(s)"
    m.statusLabel.visible = false
    m.videoList.content = content
    m.videoList.visible = true
    m.videoList.setFocus(true)

    updateFooterForIndex(0)
end sub

sub onVideosError()
    errMsg = m.fetchTask.errorMessage
    if errMsg = invalid or errMsg = "" then return

    m.isLoading = false
    print "[MainScene] Erro ao carregar videos: " + errMsg

    m.videoList.visible = false
    m.statusLabel.text = errMsg + chr(10) + chr(10) + "Pressione OK para tentar novamente."
    m.statusLabel.visible = true
    m.top.setFocus(true)
end sub

sub onVideoFocused()
    index = m.videoList.itemFocused
    updateFooterForIndex(index)
end sub

sub updateFooterForIndex(index as Integer)
    if m.videoList.content = invalid then return
    if index < 0 or index >= m.videoList.content.getChildCount() then return

    node = m.videoList.content.getChild(index)
    if node = invalid then return

    folderText = "Raiz"
    if node.hasField("folder") and node.folder <> invalid and node.folder <> ""
        folderText = node.folder
    end if

    modeText = "direct"
    if node.hasField("playbackMode") and node.playbackMode <> invalid and node.playbackMode <> ""
        modeText = node.playbackMode
    end if

    formatText = UCase(node.streamFormat)
    m.footerLabel.text = "Pasta: " + folderText + "   |   Formato: " + formatText + " (" + modeText + ")"
end sub

sub onVideoSelected()
    index = m.videoList.itemSelected
    if m.videoList.content = invalid then return
    if index < 0 or index >= m.videoList.content.getChildCount() then return

    selectedNode = m.videoList.content.getChild(index)
    if selectedNode = invalid then return

    startPlayback(selectedNode)
end sub

sub startPlayback(videoNode as Object)
    print "[MainScene] Iniciando reproducao: " + videoNode.title
    print "[MainScene] URL: " + videoNode.url + " | Format: " + videoNode.streamFormat

    hideBanner()

    ' Cria ContentNode dedicado para o player sem mutar o no da LabelList
    playContent = CreateObject("roSGNode", "ContentNode")
    playContent.title = videoNode.title
    playContent.url = videoNode.url
    playContent.streamFormat = videoNode.streamFormat

    m.videoPlayer.content = playContent
    m.videoPlayer.visible = true
    m.videoPlayer.setFocus(true)
    m.videoPlayer.control = "play"
end sub

sub stopPlayback()
    print "[MainScene] Encerrando player e devolvendo foco para LabelList."

    m.videoPlayer.control = "stop"
    m.videoPlayer.content = invalid
    m.videoPlayer.visible = false

    if m.videoList.visible
        m.videoList.setFocus(true)
    else
        m.top.setFocus(true)
    end if
end sub

sub onVideoStateChanged()
    state = m.videoPlayer.state
    print "[MainScene] Video state: " + state

    if state = "playing"
        hideBanner()
    else if state = "finished"
        stopPlayback()
    else if state = "error"
        errCode = m.videoPlayer.errorCode
        errMsg = m.videoPlayer.errorMsg
        errStr = m.videoPlayer.errorStr

        if errMsg = invalid then errMsg = ""
        if errStr = invalid then errStr = ""

        print "[MainScene] VIDEO ERROR code=" + errCode.toStr() + " msg=" + errMsg + " str=" + errStr

        stopPlayback()
        showBanner("Erro na reproducao (code " + errCode.toStr() + "): " + errMsg + " " + errStr)
    end if
end sub

sub showBanner(message as String)
    m.bannerLabel.text = message
    m.bannerBg.visible = true
end sub

sub hideBanner()
    m.bannerBg.visible = false
    m.bannerLabel.text = ""
end sub

function onKeyEvent(key as String, press as Boolean) as Boolean
    if not press then return false

    ' Botao Back durante o video: fecha player e devolve foco a lista (nao sai do app)
    if key = "back" and m.videoPlayer.visible
        stopPlayback()
        return true
    end if

    ' Se o player nao esta aberto:
    if not m.videoPlayer.visible
        ' OK em estado de erro/lista vazia recarrega o catalogo
        if key = "OK" and not m.videoList.visible and not m.isLoading
            loadVideos()
            return true
        end if

        ' Botao * (options) recarrega a lista de videos do servidor
        if key = "options" and not m.isLoading
            loadVideos()
            return true
        end if
    end if

    return false
end function
