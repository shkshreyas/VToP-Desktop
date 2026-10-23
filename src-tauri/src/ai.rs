use serde::{Deserialize, Serialize};

// ── Gemini request/response shapes ────────────────────────────────────────────

#[derive(Serialize)]
struct GeminiRequest {
    contents: Vec<GContent>,
    #[serde(rename = "generationConfig")]
    generation_config: GenConfig,
}

#[derive(Serialize)]
struct GContent {
    parts: Vec<GPart>,
}

#[derive(Serialize)]
struct GPart {
    text: String,
}

#[derive(Serialize)]
struct GenConfig {
    temperature: f32,
    #[serde(rename = "maxOutputTokens")]
    max_output_tokens: u32,
}

#[derive(Deserialize)]
struct GeminiResponse {
    candidates: Option<Vec<GCandidate>>,
    error: Option<GeminiError>,
}

#[derive(Deserialize)]
struct GCandidate {
    content: GCandidateContent,
}

#[derive(Deserialize)]
struct GCandidateContent {
    parts: Vec<GPartResponse>,
}

#[derive(Deserialize)]
struct GPartResponse {
    text: String,
}

#[derive(Deserialize)]
struct GeminiError {
    message: String,
}

// ── OpenRouter shapes ─────────────────────────────────────────────────────────

#[derive(Serialize)]
struct ORRequest {
    model: String,
    messages: Vec<ORMessage>,
    max_tokens: u32,
}

#[derive(Serialize)]
struct ORMessage {
    role: String,
    content: String,
}

#[derive(Deserialize)]
struct ORResponse {
    choices: Option<Vec<ORChoice>>,
    error: Option<ORError>,
}

#[derive(Deserialize)]
struct ORMessageResp {
    content: String,
}

#[derive(Deserialize)]
struct ORChoice {
    message: ORMessageResp,
}

#[derive(Deserialize)]
struct ORError {
    message: String,
}

// ── Tauri commands ────────────────────────────────────────────────────────────

/// Ask AI using the stored API key.
/// `provider`: "gemini" | "openrouter"
/// `model`: e.g. "gemini-2.0-flash-exp" or "google/gemini-2.0-flash-exp:free"
#[tauri::command]
pub async fn ask_ai(
    api_key: String,
    provider: String,
    model: String,
    page_content: String,
    question: String,
) -> Result<String, String> {
    let system = "You are a helpful academic assistant for VIT students. \
        Answer concisely. Use bullet points for lists. If the page data \
        contains tables (marks, attendance, timetable) refer to them directly.";

    let prompt = format!(
        "{}\n\n--- Current page data ---\n{}\n--- End page data ---\n\nStudent question: {}",
        system,
        &page_content[..page_content.len().min(6000)],
        question
    );

    match provider.as_str() {
        "openrouter" => call_openrouter(&api_key, &model, &prompt).await,
        _ => call_gemini(&api_key, &model, &prompt).await,
    }
}

async fn call_gemini(api_key: &str, model: &str, prompt: &str) -> Result<String, String> {
    let m = if model.is_empty() {
        "gemini-2.0-flash-exp"
    } else {
        model
    };

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent?key={}",
        m, api_key
    );

    let body = GeminiRequest {
        contents: vec![GContent {
            parts: vec![GPart {
                text: prompt.to_string(),
            }],
        }],
        generation_config: GenConfig {
            temperature: 0.7,
            max_output_tokens: 1024,
        },
    };

    let client = reqwest::Client::new();
    let resp = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?
        .json::<GeminiResponse>()
        .await
        .map_err(|e| format!("Parse error: {}", e))?;

    if let Some(err) = resp.error {
        return Err(format!("Gemini error: {}", err.message));
    }

    resp.candidates
        .and_then(|c| c.into_iter().next())
        .and_then(|c| c.content.parts.into_iter().next())
        .map(|p| p.text)
        .ok_or_else(|| "Empty response from Gemini".to_string())
}

async fn call_openrouter(api_key: &str, model: &str, prompt: &str) -> Result<String, String> {
    let m = if model.is_empty() {
        "google/gemini-2.0-flash-exp:free"
    } else {
        model
    };

    let body = ORRequest {
        model: m.to_string(),
        messages: vec![ORMessage {
            role: "user".to_string(),
            content: prompt.to_string(),
        }],
        max_tokens: 1024,
    };

    let client = reqwest::Client::new();
    let resp = client
        .post("https://openrouter.ai/api/v1/chat/completions")
        .bearer_auth(api_key)
        .header("HTTP-Referer", "https://vtopcc.vit.ac.in")
        .header("X-Title", "VToPCC Desktop")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?
        .json::<ORResponse>()
        .await
        .map_err(|e| format!("Parse error: {}", e))?;

    if let Some(err) = resp.error {
        return Err(format!("OpenRouter error: {}", err.message));
    }

    resp.choices
        .and_then(|c| c.into_iter().next())
        .map(|c| c.message.content.clone())
        .ok_or_else(|| "Empty response from OpenRouter".to_string())
}
