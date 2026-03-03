
from fastapi import FastAPI
import pickle
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
import numpy as np

app = FastAPI()

# Dummy training
np.random.seed(42)
X = pd.DataFrame({
    "demand": np.random.randint(10,100,300),
    "weekend": np.random.randint(0,2,300),
    "availability": np.random.randint(1,50,300)
})
y = 2000 + X["demand"]*15 + X["weekend"]*500 - X["availability"]*10

model = RandomForestRegressor()
model.fit(X,y)

@app.post("/predict")
def predict(data: dict):
    df = pd.DataFrame([data])
    price = model.predict(df)[0]
    return {"ai_price": round(float(price),2)}
