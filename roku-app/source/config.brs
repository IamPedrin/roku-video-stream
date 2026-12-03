' =============================================================================
' Configuracao central do servidor Node.js na rede local (Wi-Fi)
' Edite SERVER_IP e SERVER_PORT antes de empacotar (npm.cmd run package:roku)
' =============================================================================

function GetServerConfig() as Object
    serverIp = "10.0.0.115"
    serverPort = "3000"
    baseUrl = "http://" + serverIp + ":" + serverPort

    return {
        ip: serverIp
        port: serverPort
        baseUrl: baseUrl
        videosUrl: baseUrl + "/videos"
        healthUrl: baseUrl + "/health"
    }
end function
