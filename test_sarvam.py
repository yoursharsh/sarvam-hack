import os
from dotenv import load_dotenv
from sarvamai import SarvamAI

load_dotenv()

client = SarvamAI(api_subscription_key=os.environ["SARVAM_API_KEY"])
response = client.text.translate(
    input="Hello, how are you today?",
    source_language_code="en-IN",
    target_language_code="hi-IN",
)
print(response.translated_text)
